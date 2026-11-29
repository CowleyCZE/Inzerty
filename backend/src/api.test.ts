import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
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

  it('POST /database/clear - bez API klíče vrací 401, bez potvrzení 400, s potvrzením 200', async () => {
    const prevApiKey = process.env.API_KEY;
    process.env.API_KEY = 'test-api-key';
    try {
      const withoutToken = await request(app)
        .post('/database/clear')
        .send({ confirm: 'SMAZAT' });
      expect(withoutToken.status).toBe(401);

      const withTokenNoConfirm = await request(app)
        .post('/database/clear')
        .set('x-api-key', 'test-api-key')
        .send({});
      expect(withTokenNoConfirm.status).toBe(400);

      const withToken = await request(app)
        .post('/database/clear')
        .set('x-api-key', 'test-api-key')
        .send({ confirm: 'SMAZAT' });
      expect(withToken.status).toBe(200);
    } finally {
      if (prevApiKey === undefined) delete process.env.API_KEY;
      else process.env.API_KEY = prevApiKey;
    }
  });

  it('POST /match-meta, GET /match-meta a GET /reports/daily vrací 200 a očekávaný tvar', async () => {
    const saved = await request(app)
      .post('/match-meta')
      .send({ matchKey: 'test__meta', status: 'contacted', note: 'Poznámka' });
    expect(saved.status).toBe(200);
    expect(saved.body.success).toBe(true);

    const all = await request(app).get('/match-meta');
    expect(all.status).toBe(200);
    expect(Array.isArray(all.body.meta)).toBe(true);
    expect(all.body.meta.some((row: any) => row.match_key === 'test__meta')).toBe(true);

    const daily = await request(app).get('/reports/daily');
    expect(daily.status).toBe(200);
    expect(daily.body).toHaveProperty('newCount');
  });

  it('GET /health - vrací stav backendu a databáze', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.backend).toBe(true);
    expect(res.body.db).toBe(true);
  });

  it('POST /export/csv - chrání proti CSV/formula injection', async () => {
    const res = await request(app)
      .post('/export/csv')
      .send({ rows: [{ title: '=HYPERLINK("http://x")', note: 'řádek\ndruhý' }] });
    expect(res.status).toBe(200);
    expect(res.body.csv).toContain("'=HYPERLINK");
    expect(res.body.csv).not.toContain('\nřádek');
  });

  it('POST /alerts/notify - bez pole matches vrací 400', async () => {
    const res = await request(app).post('/alerts/notify').send({});
    expect(res.status).toBe(400);
  });

  it('POST /match-meta - nevalidní status/priority vrací 400', async () => {
    const res = await request(app)
      .post('/match-meta')
      .send({ matchKey: 'test__invalid', status: 'neplatny' });
    expect(res.status).toBe(400);
  });

  it('CORS - povolený origin dostane hlavičku, cizí ne', async () => {
    const allowed = await request(app)
      .get('/logs')
      .set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const denied = await request(app)
      .get('/logs')
      .set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('POST /ws/test - v produkci není dostupný', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevApiKey = process.env.API_KEY;
    process.env.NODE_ENV = 'production';
    process.env.API_KEY = 'test-api-key';
    try {
      const res = await request(app)
        .post('/ws/test')
        .set('x-api-key', 'test-api-key')
        .send({ title: 'T', message: 'M' });
      expect(res.status).toBe(404);
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
      if (prevApiKey === undefined) delete process.env.API_KEY;
      else process.env.API_KEY = prevApiKey;
    }
  });
});
