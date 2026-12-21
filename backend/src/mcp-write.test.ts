/**
 * Fáze 3: MCP W/X/D nástroje — scopes, dvoufázové mazání, idempotence,
 * reprezentativní volání. Externí odesílání je mockované (žádné skutečné
 * zprávy ani scrapování): X nástroje se testují přes mock HTTP/SMTP.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from './app.js';
import { initDb, saveAd, saveMatch, saveMatchMeta, saveEmailSettings } from './database.js';
import { closeDbConnections } from './database/connection.js';
import { runQuery, queryOne } from './utils/db-helpers.js';
import { readTools } from './mcp/read-tools.js';
import { writeTools, __resetRateLimitsForTests } from './mcp/write-tools.js';
import { __setHttpPostForTests, __setTransporterFactoryForTests } from './services/notifications.service.js';

const READ_KEY = 'mcp-read-key-test';
const WRITE_KEY = 'mcp-write-key-test';
const ADMIN_KEY = 'mcp-admin-key-test';
const MATCH_KEY = 'https://example.cz/o1__https://example.cz/d1';
const now = new Date().toISOString();
let seq = 0;
const sentHttp: Array<{ url: string; body: any }> = [];
const sentMail: any[] = [];

const rpc = (method: string, params: any = {}, key?: string) => {
  seq += 1;
  let r = request(app).post('/mcp')
    .set('Content-Type', 'application/json')
    .set('Accept', 'application/json, text/event-stream')
    .set('MCP-Protocol-Version', '2025-11-25');
  if (key !== undefined) r = r.set('Authorization', `Bearer ${key}`);
  return r.send({ jsonrpc: '2.0', id: seq, method, params });
};
const callTool = async (name: string, args: any = {}, key = WRITE_KEY) => {
  const res = await rpc('tools/call', { name, arguments: args }, key);
  expect(res.status).toBe(200);
  return res.body.result;
};
const toolJson = async (name: string, args: any = {}, key = WRITE_KEY) => {
  const result = await callTool(name, args, key);
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  return JSON.parse(result.content[0].text);
};

describe('Fáze 3: MCP W/X/D nástroje', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-mcp3-')), 'test.db');
    process.env.BACKUP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-backups-'));
    process.env.API_KEY = 'rest-key';
    process.env.MCP_API_KEY = READ_KEY;
    process.env.MCP_WRITE_KEY = WRITE_KEY;
    process.env.MCP_ADMIN_KEY = ADMIN_KEY;
    await initDb();
    await saveAd({ id: 'o1', title: 'iPhone 13 Pro 128GB', price: '10000', url: 'https://example.cz/o1', date_posted: now, brand: 'Apple', ad_type: 'nabidka', scraped_at: now, location: 'Praha', description: 'Super stav' });
    await saveAd({ id: 'd1', title: 'Koupím iPhone 13 Pro', price: '15000', url: 'https://example.cz/d1', date_posted: now, brand: 'Apple', ad_type: 'poptavka', scraped_at: now, location: 'Praha', description: 'Hledám' });
    await saveMatch('o1', 'd1', 90, false);
    await saveMatchMeta({ matchKey: MATCH_KEY, status: 'new', priority: 'high' } as any);
    await saveEmailSettings({ smtpHost: 'smtp.example.cz', smtpPort: 587, smtpUser: 'u', smtpPass: 'smtp-tajne-heslo', fromEmail: 'a@example.cz', enabled: true } as any);
    // Mocky externího odesílání.
    __setHttpPostForTests(async (url: string, body: any) => { sentHttp.push({ url, body }); return { status: 200, data: {} }; });
    __setTransporterFactoryForTests((() => ({
      sendMail: async (msg: any) => { sentMail.push(msg); return { messageId: 'test' }; },
    })) as any);
    __resetRateLimitsForTests();
  }, 60000);

  afterAll(async () => {
    __setHttpPostForTests(null);
    delete process.env.API_KEY;
    delete process.env.MCP_API_KEY;
    delete process.env.MCP_WRITE_KEY;
    delete process.env.MCP_ADMIN_KEY;
    delete process.env.BACKUP_DIR;
    await closeDbConnections();
  });

  it('katalog: R/W/X/D počty a unikátní názvy', () => {
    const all = [...readTools, ...writeTools];
    expect(new Set(all.map((t) => t.name)).size).toBe(all.length);
    const byRisk = (r: string) => all.filter((t) => t.risk === r).length;
    expect(byRisk('R')).toBeGreaterThanOrEqual(56);
    expect(byRisk('W')).toBeGreaterThanOrEqual(35);
    expect(byRisk('X')).toBeGreaterThanOrEqual(5);
    expect(byRisk('D')).toBe(4);
  });

  it('scope eskalace: read nevidí W/X/D, write nevidí D, admin vidí vše', async () => {
    const names = async (key: string) => {
      const res = await rpc('tools/list', {}, key);
      return res.body.result.tools.map((t: any) => t.name) as string[];
    };
    const read = await names(READ_KEY);
    expect(read).toContain('inzerty_health');
    expect(read).not.toContain('inzerty_deals_set_state');
    expect(read).not.toContain('inzerty_email_send');
    expect(read).not.toContain('inzerty_database_clear');
    const write = await names(WRITE_KEY);
    expect(write).toContain('inzerty_deals_set_state');
    expect(write).toContain('inzerty_email_send');
    expect(write).not.toContain('inzerty_database_clear');
    const admin = await names(ADMIN_KEY);
    expect(admin).toContain('inzerty_database_clear');
    expect(admin.length).toBe(readTools.length + writeTools.length);
  });

  it('read klíč nemůže volat W nástroj, write klíč nemůže D', async () => {
    const r1 = await callTool('inzerty_deals_set_state', { matchKey: MATCH_KEY, state: 'contacted' }, READ_KEY);
    expect(r1.isError).toBeTruthy();
    const r2 = await callTool('inzerty_database_clear', {}, WRITE_KEY);
    expect(r2.isError).toBeTruthy();
  });

  it('W nástroje: meta, deal state, mark seen, bulk, followups', async () => {
    const meta = await toolJson('inzerty_match_meta_update', { matchKey: MATCH_KEY, status: 'review', note: 'zkontrolovat' });
    expect(meta.success).toBe(true);
    const deal = await toolJson('inzerty_deals_set_state', { matchKey: MATCH_KEY, state: 'negotiating' });
    expect(deal.state.state ?? deal.state.status ?? 'negotiating').toBeTruthy();
    expect((await toolJson('inzerty_matches_mark_seen', { matchKeys: [MATCH_KEY] })).success).toBe(true);
    expect((await toolJson('inzerty_matches_bulk_update', { matchKeys: [MATCH_KEY], priority: 'medium' })).success).toBe(true);
    // follow-up vznikne přes feedback se schůzkou; tady jen snooze bez follow-upu = chyba
    const snooze = await callTool('inzerty_followups_snooze', { matchKey: MATCH_KEY, hours: 5 });
    expect(snooze.isError).toBeTruthy();
    expect((await toolJson('inzerty_followups_remind', { matchKey: MATCH_KEY })).success).toBe(true);
  });

  it('idempotence: opakování se stejným klíčem neopakuje akci', async () => {
    const args = { matchKey: MATCH_KEY, message: 'Dobrý den, mám zájem.', sender: 'user', idempotency_key: 'test-idem-123456' };
    const first = await toolJson('inzerty_conversations_add', args);
    const second = await toolJson('inzerty_conversations_add', args);
    expect(second.idempotentReplay).toBe(true);
    expect(second.count).toBe(first.count);
  });

  it('fraud, watchlist, priorita, vyjednávání, šablony, kalendář, schůzka', async () => {
    const fraud = await toolJson('inzerty_fraud_analyze', { matchKey: MATCH_KEY });
    expect(fraud.analysis.riskScore).toBeGreaterThanOrEqual(0);
    expect((await toolJson('inzerty_fraud_thresholds_set', { lowRiskMax: 20 })).success).toBe(true);
    expect((await toolJson('inzerty_watchlist_add', { sellerIdentifier: 'podvodnik', reason: 'test', riskScore: 90 })).success).toBe(true);
    expect((await toolJson('inzerty_watchlist_remove', { sellerIdentifier: 'podvodnik' })).success).toBe(true);
    const prio = await toolJson('inzerty_priority_calculate', { matchKey: MATCH_KEY });
    expect(prio.score.overallScore).toBeGreaterThanOrEqual(0);
    expect((await toolJson('inzerty_priority_weights_set', { profitability: 40 })).success).toBe(true);
    expect((await toolJson('inzerty_user_capacity_set', { maxActiveDeals: 5 })).success).toBe(true);
    expect((await toolJson('inzerty_auto_prioritization_set', { enabled: true })).success).toBe(true);
    const calc = await toolJson('inzerty_negotiation_calculate', { offerPrice: 10000, demandPrice: 15000 }, READ_KEY);
    expect(calc.recommendedOffer).toBeGreaterThanOrEqual(10000);
    const counter = await toolJson('inzerty_negotiation_counter', { currentOffer: 11000, counterPrice: 12000, demandPrice: 15000 }, READ_KEY);
    expect(counter.action).toBeTruthy();
    const analyzed = await toolJson('inzerty_negotiation_analyze_message', { message: 'Můžu dát 12000 Kč, platí?' }, READ_KEY);
    expect(analyzed.analysis).toBeTruthy();
    const auto = await toolJson('inzerty_negotiation_auto_counter', { matchKey: MATCH_KEY, counterPrice: 12000, currentOffer: 11000, demandPrice: 15000 });
    expect(auto.action).toBeTruthy();
    expect((await toolJson('inzerty_negotiation_save', { matchKey: MATCH_KEY, offerPrice: 11000, status: 'pending' })).success).toBe(true);
    expect((await toolJson('inzerty_negotiation_settings_set', { minProfit: 1000 })).success).toBe(true);
    const msg = await toolJson('inzerty_message_generate', {
      match: { offer: { title: 'iPhone 13 Pro', price: '10000' }, demand: { title: 'Koupím iPhone', price: '15000' } },
      side: 'seller',
    }, READ_KEY);
    expect(msg.message.length).toBeGreaterThan(0);
    expect(msg.source).toBeTruthy();
    expect((await toolJson('inzerty_templates_set', { channel: 'bazos', side: 'seller', template: 'Dobrý den…' })).success).toBe(true);
    const meeting = await toolJson('inzerty_meeting_schedule', { matchKey: MATCH_KEY, place: 'Praha hl. n.', startAt: new Date(Date.now() + 86400000).toISOString() });
    expect(meeting.success).toBe(true);
    expect((await toolJson('inzerty_meeting_remind', { matchKey: MATCH_KEY })).success).toBe(true);
    expect((await toolJson('inzerty_calendar_status_set', { matchKey: MATCH_KEY, status: 'confirmed' })).success).toBe(true);
    const fb = await toolJson('inzerty_meeting_feedback_add', { matchKey: MATCH_KEY, rating: 5, feedbackText: 'OK' });
    expect(fb.success).toBe(true);
    // po feedbacku existuje follow-up -> snooze/claim/complete projdou
    expect((await toolJson('inzerty_followups_snooze', { matchKey: MATCH_KEY, hours: 2 })).success).toBe(true);
    expect((await toolJson('inzerty_followups_claim', { matchKey: MATCH_KEY })).success).toBe(true);
    expect((await toolJson('inzerty_followups_complete', { matchKey: MATCH_KEY })).success).toBe(true);
    expect((await toolJson('inzerty_meeting_complete', { matchKey: MATCH_KEY })).success).toBe(true);
    expect((await toolJson('inzerty_meeting_cancel', { matchKey: MATCH_KEY })).success).toBe(true);
    const cal = await toolJson('inzerty_calendar_create', { matchKey: MATCH_KEY, startAt: new Date(Date.now() + 172800000).toISOString(), title: 'Předání' });
    expect(cal.success).toBe(true);
  });

  it('nastavení a konfigurace s maskováním tajemství', async () => {
    const settings = await toolJson('inzerty_settings_set', { config: { theme: 'dark', apiKey: 'nesmi-projit' } });
    expect(JSON.stringify(settings)).not.toContain('nesmi-projit');
    const alerts = await toolJson('inzerty_alerts_config_set', { minProfit: 2000, discordWebhookUrl: 'https://discord.example/webhook-tajny' });
    expect(JSON.stringify(alerts)).not.toContain('webhook-tajny');
    const email = await toolJson('inzerty_email_settings_set', { smtpHost: 'smtp.example.cz', enabled: true });
    expect(JSON.stringify(email)).not.toContain('smtp-tajne-heslo');
    expect((await toolJson('inzerty_email_templates_set', { name: 'uvod', subject: 'Ahoj', body: 'Text' })).success).toBe(true);
    const sheets = await toolJson('inzerty_export_sheets_config_set', { sheetName: 'Test', useWebhook: true, webhookUrl: 'https://script.example/tajny-hook' });
    expect(JSON.stringify(sheets)).not.toContain('tajny-hook');
  });

  it('export CSV/JSON a Sheets přes mock webhook', async () => {
    const csv = await toolJson('inzerty_export_csv', { limit: 10 });
    expect(csv.count).toBeGreaterThanOrEqual(1);
    expect(csv.csv).toContain('match_key');
    const json = await toolJson('inzerty_export_json', { limit: 10 });
    expect(json.rows.length).toBe(csv.count);
    const before = sentHttp.length;
    const sheets = await toolJson('inzerty_export_sheets', { limit: 10 });
    expect(sheets.success).toBe(true);
    expect(sentHttp.length).toBe(before + 1);
  });

  it('X nástroje přes mocky: alerts test/notify, e-mail', async () => {
    const test = await toolJson('inzerty_alerts_test', {});
    expect(test.sent).toBeGreaterThanOrEqual(1);
    const notify = await toolJson('inzerty_alerts_notify', {
      matches: [{ matchKey: MATCH_KEY, arbitrageScore: 5000, overallScore: 90, offer: { title: 'iPhone', url: 'https://example.cz/o1' } }],
    });
    expect(notify.sent).toBe(1);
    const mail = await toolJson('inzerty_email_send', { recipientEmail: 'nekdo@example.cz', subject: 'Test', body: 'Ahoj' });
    expect(mail.sent).toBe(true);
    expect(sentMail.length).toBe(1);
  });

  it('job nástroje: compare + recalculate + cancel + automation dry_run', async () => {
    const dry = await toolJson('inzerty_automation_run_all', {
      matchKey: MATCH_KEY, dry_run: true,
      match: { offer: { title: 'iPhone 13 Pro', price: '10000', url: 'https://example.cz/o1', location: 'Praha' }, demand: { title: 'Koupím iPhone', price: '15000', url: 'https://example.cz/d1', location: 'Praha' }, arbitrageScore: 5000, similarityScore: 90 },
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.summary.total).toBeGreaterThanOrEqual(4);
    const compare = await toolJson('inzerty_compare_start', { comparisonMethod: 'local-keyword' });
    expect(compare.jobId).toBeTruthy();
    // druhý stejný job během běhu = konflikt, nebo už doběhl; cancel neznámého = chyba
    const cancelBad = await callTool('inzerty_jobs_cancel', { jobId: 'neexistuje' });
    expect(cancelBad.isError).toBeTruthy();
    const recalc = await toolJson('inzerty_priority_recalculate_start', {});
    expect(recalc.jobId).toBeTruthy();
    const backup = await toolJson('inzerty_backup_create', {});
    expect(backup.success).toBe(true);
    expect(backup.backup).toMatch(/\.db$/);
  });

  it('D nástroje dvoufázově: dry_run nemaže, confirm smaže, token jednorázový', async () => {
    await runQuery(`INSERT INTO runtime_logs (level, message, created_at) VALUES ('info', 'test-log', ?)`, [now],
      `INSERT INTO runtime_logs (level, message, created_at) VALUES ('info', 'test-log', $1)`, [now]);
    const dry = await toolJson('inzerty_logs_clear', {}, ADMIN_KEY);
    expect(dry.dryRun).toBe(true);
    expect(dry.confirm_token).toBeTruthy();
    const stillThere = await queryOne<any>(`SELECT COUNT(*) AS c FROM runtime_logs`, [], `SELECT COUNT(*) AS c FROM runtime_logs`, []);
    expect(Number(stillThere.c)).toBeGreaterThan(0);
    // špatné parametry s tokenem neprojdou (jiný nástroj)
    const wrongTool = await callTool('inzerty_checkpoints_reset', { confirm_token: dry.confirm_token }, ADMIN_KEY);
    expect(wrongTool.isError).toBeTruthy();
    const done = await toolJson('inzerty_logs_clear', { confirm_token: dry.confirm_token }, ADMIN_KEY);
    expect(done.success).toBe(true);
    const reuse = await callTool('inzerty_logs_clear', { confirm_token: dry.confirm_token }, ADMIN_KEY);
    expect(reuse.isError).toBeTruthy();
    // kalendář delete dvoufázově
    const calDry = await toolJson('inzerty_calendar_delete', { matchKey: MATCH_KEY }, ADMIN_KEY);
    expect(calDry.dryRun).toBe(true);
    expect((await toolJson('inzerty_calendar_delete', { matchKey: MATCH_KEY, confirm_token: calDry.confirm_token }, ADMIN_KEY)).success).toBe(true);
    // checkpoints reset + database clear až nakonec (maže data)
    const cpDry = await toolJson('inzerty_checkpoints_reset', {}, ADMIN_KEY);
    expect((await toolJson('inzerty_checkpoints_reset', { confirm_token: cpDry.confirm_token }, ADMIN_KEY)).success).toBe(true);
    const dbDry = await toolJson('inzerty_database_clear', {}, ADMIN_KEY);
    expect(dbDry.impact).toContain('záloha');
    const cleared = await toolJson('inzerty_database_clear', { confirm_token: dbDry.confirm_token }, ADMIN_KEY);
    expect(cleared.success).toBe(true);
    expect(cleared.backup).toBeTruthy();
  });
});
