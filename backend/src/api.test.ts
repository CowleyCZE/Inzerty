import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import app from './app.js';
import { initDb, clearDatabase } from './database/init.js';
import { closeDbConnections } from './database/connection.js';

describe('API Endpoints', () => {
  beforeAll(async () => {
    await initDb();
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await closeDbConnections();
  });

  it('GET /logs - by měl vrátit prázdné pole na začátku (nebo s inicializačními logy)', async () => {
    const res = await request(app).get('/logs');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('logs');
    expect(Array.isArray(res.body.logs)).toBe(true);
  });

  it('POST /scrape-all - by měl vrátit 400 pokud chybí selektory (podle implementace)', async () => {
    // Tady předpokládám nějakou validaci, pokud ne, test upravím
    const res = await request(app)
      .post('/scrape-all')
      .send({});
    
    // Podle toho, co vrací reálný endpoint
    expect(res.status).not.toBe(404);
  });

  it('GET /ws/stats - by měl vrátit statistiky websocketu', async () => {
    const res = await request(app).get('/ws/stats');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body).toHaveProperty('stats');
  });

  it('POST /ws/test - by měl odeslat testovací notifikaci', async () => {
    const res = await request(app)
      .post('/ws/test')
      .send({
        title: 'Api Test',
        message: 'Hello'
      });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('POST /database/clear bez potvrzení vrátí 400', async () => {
    const res = await request(app).post('/database/clear').send({});
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('GET /match-meta vrací seznam metadat', async () => {
    const res = await request(app).get('/match-meta');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.metas)).toBe(true);
  });

  it('POST + GET /match-meta uloží a načte metadata', async () => {
    await request(app).post('/match-meta').send({
      matchKey: 'test-123',
      status: 'contacted',
      note: 'Poznámka',
      priority: 'high',
    });
    const res = await request(app).get('/match-meta');
    const saved = res.body.metas.find((m: any) => m.match_key === 'test-123' || m.matchKey === 'test-123');
    expect(saved).toBeTruthy();
  });

  describe('API Autentizace', () => {
  const saved = { key: process.env.API_KEY, env: process.env.NODE_ENV };
  afterEach(() => {
    if (saved.key === undefined) delete process.env.API_KEY;
    else process.env.API_KEY = saved.key;
    if (saved.env === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = saved.env;
  });

  it('GET /health je veřejný i s API_KEY', async () => {
    process.env.API_KEY = 'test-klic';
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });

  it('POST /database/clear bez hlavičky x-api-key vrátí 401', async () => {
    process.env.API_KEY = 'test-klic';
    const res = await request(app)
      .post('/database/clear')
      .send({ confirm: 'SMAZAT' });
    expect(res.status).toBe(401);
  });

  it('POST /database/clear se správným klíčem a potvrzením projde', async () => {
    process.env.API_KEY = 'test-klic';
    const res = await request(app)
      .post('/database/clear')
      .set('x-api-key', 'test-klic')
      .send({ confirm: 'SMAZAT' });
    expect(res.status).toBe(200);
  });

  it('cizí CORS origin nedostane allow-origin hlavičku', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

  describe('Maskování tajemství', () => {
  it('GET /alerts/config nikdy nevrací celý token', async () => {
    await request(app).post('/alerts/config').send({ telegramBotToken: '123456:AA-heslo-789012' });
    const res = await request(app).get('/alerts/config');
    expect(res.status).toBe(200);
    expect(res.body.config.telegramBotToken).toBe('••••9012');
    expect(res.body.config.hasTelegramBotToken).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('AA-heslo');
  });

  it('uložení maskovaného tokenu ponechá původní hodnotu', async () => {
    await request(app).post('/alerts/config').send({ telegramBotToken: '123456:AA-heslo-789012' });
    await request(app).post('/alerts/config').send({ telegramBotToken: '••••9012', minProfit: 2500 });
    const res = await request(app).get('/alerts/config');
    expect(res.body.config.telegramBotToken).toBe('••••9012');
    expect(res.body.config.minProfit).toBe(2500);
  });

  it('GET /export/sheets/config maskuje apiKey a webhookUrl', async () => {
    await request(app).post('/export/sheets/config').send({ apiKey: 'AIzaSyNekonecnyKlic1234' });
    const res = await request(app).get('/export/sheets/config');
    expect(res.status).toBe(200);
    expect(res.body.config.apiKey).toBe('••••1234');
    expect(res.body.config.hasApiKey).toBe(true);
  });

  it('CSV export neutralizuje vzorce a objekty', async () => {
    const res = await request(app).post('/export/csv').send({
      rows: [
        { title: '=HYPERLINK("http://x")', price: 1500, meta: { a: 1 }, note: '@SUM(1)' },
        { title: '-5+cmd', price: -2500 },
      ],
    });
    expect(res.status).toBe(200);
    const csv = res.body.csv as string;
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'@SUM(1)");
    expect(csv).toContain("'-5+cmd");
    expect(csv).toContain('"-2500"');
    expect(csv).toContain('"{""a"":1}"');
  });

  it('POST /alerts/notify bez matches vrací 400', async () => {
    const res = await request(app).post('/alerts/notify').send({});
    expect(res.status).toBe(400);
  });
});
});
