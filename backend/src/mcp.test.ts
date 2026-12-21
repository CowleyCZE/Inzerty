/**
 * Fáze 2: MCP server jen pro čtení — handshake, autentizace, nástroje.
 * Harness mluví JSON-RPC stejně jako šablona klienta Muse
 * (initialize → notifications/initialized → tools/list → tools/call);
 * rozdíl: lokálně HTTP bez TLS, klient Muse vyžaduje HTTPS/443 (fáze 4).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from './app.js';
import { initDb, saveAd, saveMatch, saveMatchMeta, saveEmailSettings } from './database.js';
import { closeDbConnections } from './database/connection.js';
import { runQuery } from './utils/db-helpers.js';
import { readTools } from './mcp/read-tools.js';
import { writeTools } from './mcp/write-tools.js';

const READ_KEY = 'mcp-read-key-test';
const now = new Date().toISOString();
let seq = 0;

const rpc = (method: string, params: any = {}, opts: { key?: string; protocol?: string; origin?: string; host?: string } = {}) => {
  seq += 1;
  let r = request(app).post('/mcp')
    .set('Content-Type', 'application/json')
    .set('Accept', 'application/json, text/event-stream')
    .set('MCP-Protocol-Version', opts.protocol || '2025-11-25');
  if (opts.key !== undefined) r = r.set('Authorization', `Bearer ${opts.key}`);
  if (opts.origin) r = r.set('Origin', opts.origin);
  if (opts.host) r = r.set('Host', opts.host);
  return r.send({ jsonrpc: '2.0', id: seq, method, params });
};

const notifyInitialized = (key = READ_KEY, protocol = '2025-11-25') =>
  request(app).post('/mcp')
    .set('Content-Type', 'application/json')
    .set('Accept', 'application/json, text/event-stream')
    .set('MCP-Protocol-Version', protocol)
    .set('Authorization', `Bearer ${key}`)
    .send({ jsonrpc: '2.0', method: 'notifications/initialized' });

const callTool = async (name: string, args: any = {}, key = READ_KEY) => {
  const res = await rpc('tools/call', { name, arguments: args }, { key });
  expect(res.status).toBe(200);
  return res.body.result;
};
const toolJson = async (name: string, args: any = {}, key = READ_KEY) => {
  const result = await callTool(name, args, key);
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.content[0].text);
};

describe('Fáze 2: MCP read-only server', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-mcp-')), 'test.db');
    process.env.API_KEY = 'rest-key';
    process.env.MCP_API_KEY = READ_KEY;
    await initDb();
    await saveAd({ id: 'o1', title: 'iPhone 13 Pro 128GB', price: '10000', url: 'https://example.cz/o1', date_posted: now, brand: 'Apple', ad_type: 'nabidka', scraped_at: now, location: 'Praha', description: 'Super stav' });
    await saveAd({ id: 'd1', title: 'Koupím iPhone 13 Pro', price: '15000', url: 'https://example.cz/d1', date_posted: now, brand: 'Apple', ad_type: 'poptavka', scraped_at: now, location: 'Praha', description: 'Hledám' });
    await saveMatch('o1', 'd1', 90, false);
    await saveMatchMeta({ matchKey: 'https://example.cz/o1__https://example.cz/d1', status: 'new', priority: 'high' } as any);
    await runQuery(
      `UPDATE alert_settings SET telegram_bot_token = '123456:TAJNY-TOKEN-abcdef' WHERE id = 1`, [],
      `UPDATE alert_settings SET telegram_bot_token = '123456:TAJNY-TOKEN-abcdef' WHERE id = 1`, [],
    );
    await runQuery(
      `UPDATE export_settings SET api_key = 'sheets-tajny-klic-123456' WHERE id = 1`, [],
      `UPDATE export_settings SET api_key = 'sheets-tajny-klic-123456' WHERE id = 1`, [],
    );
    await saveEmailSettings({ smtpHost: 'smtp.example.cz', smtpPort: 587, smtpUser: 'u', smtpPass: 'smtp-tajne-heslo', enabled: true } as any);
  }, 60000);

  afterAll(async () => {
    delete process.env.API_KEY;
    delete process.env.MCP_API_KEY;
    await closeDbConnections();
  });

  it('bez klíče a se špatným klíčem vrací 401', async () => {
    expect((await rpc('tools/list')).status).toBe(401);
    expect((await rpc('tools/list', {}, { key: 'spatny' })).status).toBe(401);
  });

  it('cizí Origin a Host odmítne (DNS rebinding)', async () => {
    expect((await rpc('tools/list', {}, { key: READ_KEY, origin: 'https://evil.example' })).status).toBe(403);
    expect((await rpc('tools/list', {}, { key: READ_KEY, host: 'evil.example' })).status).toBe(403);
  });

  it('produkce bez MCP klíče vrací 503', async () => {
    const prevKey = process.env.MCP_API_KEY;
    const prevEnv = process.env.NODE_ENV;
    delete process.env.MCP_API_KEY;
    process.env.NODE_ENV = 'production';
    try {
      expect((await rpc('tools/list')).status).toBe(503);
    } finally {
      process.env.MCP_API_KEY = prevKey;
      if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
    }
  });

  it.each(['2025-03-26', '2025-06-18', '2025-11-25'])('handshake protokolu %s', async (protocol) => {
    const init = await rpc('initialize', {
      protocolVersion: protocol,
      capabilities: {},
      clientInfo: { name: 'muse-test', version: '0' },
    }, { key: READ_KEY, protocol });
    expect(init.status).toBe(200);
    expect(init.body.result.protocolVersion).toBe(protocol);
    expect(init.body.result.serverInfo.name).toBe('inzerty');
    expect(init.body.result.capabilities.tools).toBeDefined();
    expect(init.body.result.capabilities.resources).toBeUndefined();
    expect(init.body.result.capabilities.prompts).toBeUndefined();
    const notif = await notifyInitialized(READ_KEY, protocol);
    expect([200, 202]).toContain(notif.status);
  });

  it('tools/list obsahuje jen read nástroje z katalogu', async () => {
    const res = await rpc('tools/list', {}, { key: READ_KEY });
    const tools = res.body.result.tools;
    expect(tools.length).toBe(readTools.length + writeTools.filter((t) => t.risk === 'R').length);
    expect(tools.length).toBeGreaterThanOrEqual(50);
    for (const t of tools) {
      expect(t.name).toMatch(/^inzerty_/);
      expect(t.description).toContain('[R]');
      expect(t.annotations.readOnlyHint).toBe(true);
      expect(t.inputSchema.type).toBe('object');
    }
    const names = tools.map((t: any) => t.name);
    for (const forbidden of ['inzerty_database_clear', 'inzerty_scrape_start', 'inzerty_email_send', 'inzerty_match_meta_update']) {
      expect(names).not.toContain(forbidden);
    }
  });

  it('reprezentativní volání napříč doménami', async () => {
    expect((await toolJson('inzerty_health')).db).toBe(true);
    expect((await toolJson('inzerty_ads_list', { brand: 'Apple' })).total).toBe(2);
    const ad = await toolJson('inzerty_ads_get', { id: 'o1' });
    expect(ad.title).toContain('iPhone');
    expect(ad).not.toHaveProperty('embedding');
    expect(ad).not.toHaveProperty('seller_info');
    const matches = await toolJson('inzerty_matches_list', { minProfit: 1000 });
    expect(matches.total).toBe(1);
    expect(matches.matches[0].arbitrageScore).toBe(5000);
    const key = matches.matches[0].matchKey;
    expect((await toolJson('inzerty_matches_get', { matchKey: key })).matchKey).toBe(key);
    expect((await toolJson('inzerty_match_meta_get', { matchKey: key })).priority).toBe('high');
    expect((await toolJson('inzerty_match_meta_list', { limit: 1 })).items.length).toBe(1);
    expect((await toolJson('inzerty_deals_pipeline')).pipeline.length).toBeGreaterThan(0);
    expect((await toolJson('inzerty_followups_summary')).today).toBeDefined();
    expect((await toolJson('inzerty_fraud_report')).report).toBeDefined();
    expect((await toolJson('inzerty_fraud_thresholds_get')).thresholds).toBeDefined();
    expect((await toolJson('inzerty_priority_weights_get')).weights.profit_weight).toBeDefined();
    expect((await toolJson('inzerty_priority_dashboard', { limit: 5 })).stats).toBeDefined();
    expect((await toolJson('inzerty_analytics_overview')).analytics).toBeDefined();
    expect((await toolJson('inzerty_negotiation_settings_get')).settings.minProfit).toBeDefined();
    expect((await toolJson('inzerty_templates_list')).templates).toBeDefined();
    expect((await toolJson('inzerty_conversations_list')).history).toBeDefined();
    const suggest = await toolJson('inzerty_meeting_suggest', { offerLocation: 'Praha' });
    expect(suggest.source).toBe('template');
    expect(suggest.suggestions.length).toBeGreaterThan(0);
    expect((await toolJson('inzerty_meeting_list')).items).toBeDefined();
    expect((await toolJson('inzerty_calendar_list')).items).toBeDefined();
    expect((await toolJson('inzerty_settings_get')).ollamaModel).toBeDefined();
    expect((await toolJson('inzerty_ollama_status')).model).toBeDefined();
    expect((await toolJson('inzerty_report_daily')).newCount).toBeDefined();
    expect((await toolJson('inzerty_jobs_list')).jobs).toBeDefined();
    expect((await toolJson('inzerty_notifications_list', { after: 0 })).cursor).toBeDefined();
    expect((await toolJson('inzerty_logs_list', { limit: 5 })).items.length).toBeLessThanOrEqual(5);
    expect((await toolJson('inzerty_checkpoints_list')).items).toBeDefined();
    expect((await toolJson('inzerty_watchlist_list')).items).toBeDefined();
    expect((await toolJson('inzerty_market_trends')).trends).toBeDefined();
    expect((await toolJson('inzerty_historical_accuracy')).accuracy).toBeNull();
  });

  it('tajemství se vrací jen maskovaná', async () => {
    const alerts = await toolJson('inzerty_alerts_config_get');
    expect(JSON.stringify(alerts)).not.toContain('TAJNY-TOKEN');
    expect(alerts.config.hasTelegramBotToken).toBe(true);
    const sheets = await toolJson('inzerty_export_sheets_config_get');
    expect(JSON.stringify(sheets)).not.toContain('sheets-tajny-klic');
    const email = await toolJson('inzerty_email_settings_get');
    expect(JSON.stringify(email)).not.toContain('smtp-tajne-heslo');
    expect(email.settings.hasSmtp_pass).toBe(true);
  });

  it('stránkování má strop a neexistující záznam je isError', async () => {
    const page = await toolJson('inzerty_ads_list', { limit: 200 });
    expect(page.limit).toBe(200);
    const bad = await rpc('tools/call', { name: 'inzerty_ads_list', arguments: { limit: 9999 } }, { key: READ_KEY });
    expect(bad.body.result?.isError || bad.body.error).toBeTruthy();
    const missing = await callTool('inzerty_matches_get', { matchKey: 'neexistuje__x' });
    expect(missing.isError).toBe(true);
  });

  it('audit log zaznamená volání bez tajemství', async () => {
    await toolJson('inzerty_health');
    const { queryAll } = await import('./utils/db-helpers.js');
    const rows = await queryAll<any>(
      `SELECT * FROM audit_log WHERE actor = 'mcp' ORDER BY id DESC LIMIT 5`, [],
      `SELECT * FROM audit_log WHERE actor = 'mcp' ORDER BY id DESC LIMIT 5`, [],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(READ_KEY);
  });
});
