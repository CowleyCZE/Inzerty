import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from './app.js';
import { initDb } from './database.js';
import { closeDbConnections } from './database/connection.js';
import { __setHttpPostForTests, __setTransporterFactoryForTests } from './services/notifications.service.js';

const KEY = 'notif-key';
const auth = (r: request.Test) => r.set('x-api-key', KEY);
const calls: Array<{ url: string; body: any }> = [];

describe('Fáze 1b: skutečné odesílání (mock HTTP/SMTP)', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-notif-')), 'test.db');
    process.env.API_KEY = KEY;
    await initDb();
    __setHttpPostForTests(async (url, body) => {
      calls.push({ url, body });
      if (url.includes('fail.example')) return { status: 500 };
      return { status: 200, data: { ok: true } };
    });
  }, 60000);

  afterAll(async () => {
    __setHttpPostForTests(null);
    __setTransporterFactoryForTests(null);
    delete process.env.API_KEY;
    await closeDbConnections();
  });

  it('alerts test skutečně volá Telegram a Discord', async () => {
    await auth(request(app).post('/alerts/config')).send({
      telegramBotToken: 'tok123', telegramChatId: '42',
      discordWebhookUrl: 'https://discord.example/hook', emailWebhookUrl: '',
      minProfit: 100, minScore: 10, enabled: true, autoSendAfterCompare: false,
    });
    calls.length = 0;
    const res = await auth(request(app).post('/alerts/test')).send({});
    expect(res.status).toBe(200);
    expect(calls.some((c) => c.url.includes('api.telegram.org'))).toBe(true);
    expect(calls.some((c) => c.url.includes('discord.example'))).toBe(true);
  });

  it('alerts notify bez matches pole vrací 400, s TOP shodou odesílá', async () => {
    expect((await auth(request(app).post('/alerts/notify')).send({})).status).toBe(400);
    calls.length = 0;
    const res = await auth(request(app).post('/alerts/notify')).send({
      matches: [{ matchKey: 'a__b', arbitrageScore: 5000, realOpportunityScore: 90, offer: { title: 'iPhone', url: 'https://x.cz/1' } }],
    });
    expect(res.body.sent).toBe(1);
    expect(calls.length).toBeGreaterThan(0);
  });

  it('sheets webhook skutečně POSTuje, přímé API je poctivě 501', async () => {
    await auth(request(app).post('/export/sheets/config')).send({
      apiKey: '', spreadsheetId: 's1', sheetName: 'List',
      webhookUrl: 'https://script.example/hook', useWebhook: false,
    });
    calls.length = 0;
    const wh = await auth(request(app).post('/export/sheets/webhook')).send({ rows: [{ a: 1 }] });
    expect(wh.status).toBe(200);
    expect(wh.body.updatedRows).toBe(1);
    expect(calls[0]?.url).toContain('script.example');

    const direct = await auth(request(app).post('/export/sheets')).send({ rows: [{ a: 1 }] });
    expect(direct.status).toBe(501);
    expect(direct.body.success).toBe(false);
  });

  it('selhání webhooku vrací 502, ne fake úspěch', async () => {
    await auth(request(app).post('/export/sheets/config')).send({
      spreadsheetId: 's1', sheetName: 'List', webhookUrl: 'https://fail.example/hook', useWebhook: true,
    });
    const res = await auth(request(app).post('/export/sheets/webhook')).send({ rows: [{ a: 1 }] });
    expect(res.status).toBe(502);
    expect(res.body.updatedRows).toBe(0);
  });

  it('e-mail přes SMTP mock; bez povolení poctivá chyba', async () => {
    const disabled = await auth(request(app).post('/email/send')).send({ to: 'a@example.cz', subject: 'x', body: 'y' });
    expect(disabled.status).toBe(400);
    expect(disabled.body.sent).toBe(false);

    const sendMail = vi.fn(async () => ({ messageId: '1' }));
    __setTransporterFactoryForTests(() => ({ sendMail }));
    await auth(request(app).post('/email/settings')).send({
      smtpHost: 'smtp.example', smtpPort: 587, smtpUser: 'u', smtpPass: 'p',
      fromEmail: 'bot@example.cz', fromName: 'Inzerty', enabled: true,
    });
    const ok = await auth(request(app).post('/email/send')).send({ to: 'a@example.cz', subject: 'Předmět', body: 'Text' });
    expect(ok.status).toBe(200);
    expect(sendMail).toHaveBeenCalledOnce();
  });

  it('meeting suggest je označený jako šablonový', async () => {
    const res = await auth(request(app).post('/meeting/suggest')).send({ offerLocation: 'Praha', demandLocation: 'Praha' });
    expect(res.body.source).toBe('template');
    expect(res.body.note).toContain('Google Places');
  });
});
