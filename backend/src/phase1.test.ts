import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from './app.js';
import { initDb, saveAd, saveMatch, saveMatchMeta } from './database.js';
import { closeDbConnections } from './database/connection.js';

const KEY = 'phase1-key';
const auth = (r: request.Test) => r.set('x-api-key', KEY);
const now = new Date().toISOString();

describe('Fáze 1a: dorovnání endpointů', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-p1-')), 'test.db');
    process.env.API_KEY = KEY;
    await initDb();
    await saveAd({ id: 'o1', title: 'iPhone 13 Pro 128GB', price: '10000', url: 'https://example.cz/o1', date_posted: now, brand: 'Apple', ad_type: 'nabidka', scraped_at: now, location: 'Praha', description: 'Super stav' });
    await saveAd({ id: 'd1', title: 'Koupím iPhone 13 Pro 128GB', price: '15000', url: 'https://example.cz/d1', date_posted: now, brand: 'Apple', ad_type: 'poptavka', scraped_at: now, location: 'Praha', description: 'Hledám' });
    await saveMatch('o1', 'd1', 90, false);
    await saveMatchMeta({ matchKey: 'https://example.cz/o1__https://example.cz/d1', status: 'new', priority: 'high' } as any);
  }, 60000);

  afterAll(async () => {
    delete process.env.API_KEY;
    await closeDbConnections();
  });

  it('ads list/get s filtry a stránkováním', async () => {
    const list = await auth(request(app).get('/ads?brand=Apple&adType=nabidka&limit=10'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.ads[0].id).toBe('o1');
    const one = await auth(request(app).get('/ads/o1'));
    expect(one.body.ad.title).toContain('iPhone');
    expect((await auth(request(app).get('/ads/neexistuje'))).status).toBe(404);
  });

  it('matches list/get z DB s kanonickým match_key', async () => {
    const list = await auth(request(app).get('/matches?minProfit=1000'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.matches[0].matchKey).toBe('https://example.cz/o1__https://example.cz/d1');
    expect(list.body.matches[0].arbitrageScore).toBe(5000);
    expect(list.body.matches[0].meta.priority).toBe('high');
    const key = encodeURIComponent(list.body.matches[0].matchKey);
    const one = await auth(request(app).get(`/matches/${key}`));
    expect(one.status).toBe(200);
  });

  it('match-meta GET list a validace enumů', async () => {
    const list = await auth(request(app).get('/match-meta'));
    expect(list.body.count).toBeGreaterThanOrEqual(1);
    const bad = await auth(request(app).post('/match-meta')).send({ matchKey: 'x__y', status: 'nesmysl' });
    expect(bad.status).toBe(400);
  });

  it('analytics overview/period', async () => {
    expect((await auth(request(app).get('/analytics'))).status).toBe(200);
    expect((await auth(request(app).get('/analytics/period/30'))).status).toBe(200);
    expect((await auth(request(app).get('/analytics/period/0'))).status).toBe(400);
  });

  it('watchlist a checkpoints', async () => {
    const add = await auth(request(app).post('/fraud/watchlist')).send({ sellerIdentifier: 'seller1', reason: 'test', riskScore: 90 });
    expect(add.status).toBe(201);
    const list = await auth(request(app).get('/fraud/watchlist'));
    expect(list.body.watchlist.some((w: any) => w.seller_identifier === 'seller1')).toBe(true);
    expect((await auth(request(app).delete('/fraud/watchlist/seller1'))).status).toBe(200);
    expect((await auth(request(app).get('/checkpoints'))).status).toBe(200);
    expect((await auth(request(app).post('/checkpoints/reset')).send({})).status).toBe(400);
  });

  it('conversations POST a calendar delete', async () => {
    const mk = 'https://example.cz/o1__https://example.cz/d1';
    const add = await auth(request(app).post('/conversations')).send({ matchKey: mk, message: 'Dobrý den', sender: 'user' });
    expect(add.status).toBe(201);
    expect(add.body.history.length).toBe(1);
    const bad = await auth(request(app).post('/conversations')).send({ matchKey: mk, message: 'x', sender: 'robot' });
    expect(bad.status).toBe(400);

    const ev = await auth(request(app).post('/calendar/event')).send({ matchKey: mk, event: { startAt: new Date(Date.now() + 86400000).toISOString(), title: 'Předání' } });
    expect(ev.status).toBe(200);
    const del = await auth(request(app).delete(`/calendar/event/${encodeURIComponent(mk)}`));
    expect(del.status).toBe(200);
    expect((await auth(request(app).delete(`/calendar/event/${encodeURIComponent(mk)}`))).status).toBe(404);
  });

  it('deals GET bez vedlejších efektů a validace stavu', async () => {
    const missing = await auth(request(app).get(`/deals/${encodeURIComponent('a__b')}/state`));
    expect(missing.status).toBe(404);
    const bad = await auth(request(app).post(`/deals/${encodeURIComponent('a__b')}/state`)).send({ state: 'nesmysl' });
    expect(bad.status).toBe(400);
    const ok = await auth(request(app).post(`/deals/${encodeURIComponent('a__b')}/state`)).send({ state: 'contacted' });
    expect(ok.status).toBe(200);
    expect(ok.body.state.state).toBe('contacted');
  });

  it('šablony a nastavení perzistují v DB, tajemství se neukládají', async () => {
    await auth(request(app).post('/templates/messages')).send({ channel: 'bazos', side: 'seller', template: 'Dobrý den, mám zájem.' });
    const tpl = await auth(request(app).get('/templates/messages'));
    expect(tpl.body.templates.bazos_seller).toContain('zájem');

    await auth(request(app).post('/settings')).send({ ollamaModel: 'llama3.2:1b', config: { signature: 'Cowley', telegramBotToken: 'SECRET', nested: { apiKey: 'SECRET2', ok: 1 } } });
    const settings = await auth(request(app).get('/settings'));
    expect(settings.body.ollamaModel).toBe('llama3.2:1b');
    expect(JSON.stringify(settings.body)).not.toContain('SECRET');
    expect(settings.body.config.signature).toBe('Cowley');
  });

  it('ai/generate-message vrací source fallback bez Ollamy', async () => {
    const res = await auth(request(app).post('/ai/generate-message')).send({
      match: { offer: { title: 'iPhone 13', price: '10000', location: 'Praha' }, demand: { title: 'Koupím iPhone 13', price: '15000', location: 'Praha' }, arbitrageScore: 5000, similarityScore: 90 },
      side: 'seller', channel: 'bazos',
    });
    expect(res.status).toBe(200);
    expect(res.body.source).toBe('fallback');
    expect(res.body.text.length).toBeGreaterThan(10);
  });

  it('CSV formula injection je neutralizovaná', async () => {
    const res = await auth(request(app).post('/export/csv')).send({ rows: [{ title: '=HYPERLINK("http://x")', price: 100 }] });
    expect(res.body.csv).toContain("'=HYPERLINK");
  });
});
