import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from './app.js';
import { initDb } from './database.js';
import { closeDbConnections } from './database/connection.js';
import { isWsAuthorized } from './websocket.js';

const KEY = 'test-api-key-123456';

describe('Fáze 0: bezpečnost API', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-sec-')), 'test.db');
    process.env.API_KEY = KEY;
    await initDb();
  }, 60000);

  afterAll(async () => {
    delete process.env.API_KEY;
    await closeDbConnections();
  });

  it('GET /health je veřejný a bez dat', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('error');
  });

  it('bez API klíče vrací 401, s klíčem 200', async () => {
    expect((await request(app).get('/logs')).status).toBe(401);
    expect((await request(app).get('/logs').set('x-api-key', 'spatny')).status).toBe(401);
    expect((await request(app).get('/logs').set('x-api-key', KEY)).status).toBe(200);
  });

  it('cizí CORS origin nedostane povolení, lokální ano', async () => {
    const evil = await request(app).get('/logs').set('x-api-key', KEY).set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const good = await request(app).get('/logs').set('x-api-key', KEY).set('Origin', 'http://localhost:5173');
    expect(good.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('alerts config maskuje tajemství a maska při uložení zachová původní', async () => {
    const save = await request(app).post('/alerts/config').set('x-api-key', KEY)
      .send({ telegramBotToken: '123456:SECRETTOKEN', telegramChatId: '42', discordWebhookUrl: 'https://discord.example/hooksecret', minProfit: 100, minScore: 50, enabled: true, autoSendAfterCompare: false, hacker: 'x' });
    expect(save.status).toBe(200);
    expect(JSON.stringify(save.body)).not.toContain('SECRETTOKEN');
    expect(save.body.config.hasTelegramBotToken).toBe(true);
    expect(save.body.config).not.toHaveProperty('hacker');

    const got = await request(app).get('/alerts/config').set('x-api-key', KEY);
    expect(JSON.stringify(got.body)).not.toContain('SECRETTOKEN');
    expect(JSON.stringify(got.body)).not.toContain('hooksecret');

    // Uložení s maskou nesmí tajemství přepsat
    await request(app).post('/alerts/config').set('x-api-key', KEY)
      .send({ ...got.body.config, minProfit: 200 });
    const got2 = await request(app).get('/alerts/config').set('x-api-key', KEY);
    expect(got2.body.config.hasTelegramBotToken).toBe(true);
    expect(got2.body.config.minProfit).toBe(200);
  });

  it('sheets a email config maskují tajemství', async () => {
    await request(app).post('/export/sheets/config').set('x-api-key', KEY)
      .send({ apiKey: 'AIzaSECRETKEY', spreadsheetId: 'sheet1', sheetName: 'List', webhookUrl: 'https://script.example/secretpath', useWebhook: true });
    const sheets = await request(app).get('/export/sheets/config').set('x-api-key', KEY);
    expect(JSON.stringify(sheets.body)).not.toContain('AIzaSECRETKEY');
    expect(JSON.stringify(sheets.body)).not.toContain('secretpath');

    await request(app).post('/email/settings').set('x-api-key', KEY)
      .send({ smtpHost: 'smtp.example', smtpPort: 587, smtpUser: 'u@example.cz', smtpPass: 'heslo12345', fromEmail: 'a@example.cz', enabled: true });
    const email = await request(app).get('/email/settings').set('x-api-key', KEY);
    expect(JSON.stringify(email.body)).not.toContain('heslo12345');
  });

  it('destruktivní endpointy bez potvrzení vrací 400', async () => {
    expect((await request(app).post('/database/clear').set('x-api-key', KEY).send({})).status).toBe(400);
    expect((await request(app).post('/logs/clear').set('x-api-key', KEY).send({})).status).toBe(400);
    expect((await request(app).post('/logs/clear').set('x-api-key', KEY).send({ confirm: 'SMAZAT' })).status).toBe(200);
  });

  it('neznámý endpoint 404 s jednotným tvarem', async () => {
    const res = await request(app).get('/neexistuje').set('x-api-key', KEY);
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('WebSocket vyžaduje token', () => {
    expect(isWsAuthorized(new URL('http://localhost:3002/?userId=a'))).toBe(false);
    expect(isWsAuthorized(new URL(`http://localhost:3002/?userId=a&token=${KEY}`))).toBe(true);
    expect(isWsAuthorized(new URL('http://localhost:3002/?token=spatny'))).toBe(false);
  });
});
