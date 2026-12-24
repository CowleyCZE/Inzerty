/**
 * Dávka 3: souhrnný digest (G), automatický follow-up po contacted (E)
 * a čerstvost shod v seznamu (C). REST i MCP nástroj nad stejnou službou.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from './app.js';
import { initDb } from './database.js';
import { getSqliteDb, closeDbConnections } from './database/connection.js';
import { readTools } from './mcp/read-tools.js';
import { writeTools } from './mcp/write-tools.js';

const DAY = 24 * 3600 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
const key = (id: string) => `https://example.cz/o-${id}__https://example.cz/d-${id}`;

const tool = (tools: typeof readTools, name: string) => {
  const found = tools.find((t) => t.name === name);
  if (!found) throw new Error(`Nástroj ${name} chybí v katalogu`);
  return found;
};

describe('Dávka 3: digest, auto follow-up, čerstvost', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-batch3-')), 'test.db');
    delete process.env.API_KEY;
    await initDb();
    const db = await getSqliteDb();

    const ad = async (
      id: string, type: string, price: number, source: string,
      datePosted: string, scrapedAt: string,
    ) => {
      await db.run(
        `INSERT INTO ads (id, title, price, price_value, url, brand, ad_type, source, date_posted, posted_at, scraped_at, location)
         VALUES (?, ?, ?, ?, ?, 'Apple', ?, ?, ?, ?, ?, 'Praha')`,
        [id, `${type} ${id}`, String(price), price, `https://example.cz/${id}`, type, source, datePosted, datePosted, scrapedAt],
      );
    };
    const match = async (
      id: string, similarity: number, metaStatus: string, resolved: number,
      lastActionAt: string, dealState: string,
      followUpAt = '', followUpState = 'none',
    ) => {
      await db.run(
        `INSERT INTO matches (offer_id, demand_id, similarity_score, is_ai_match, created_at) VALUES (?, ?, ?, 0, ?)`,
        [`o-${id}`, `d-${id}`, similarity, iso(0)],
      );
      await db.run(
        `INSERT INTO match_meta (match_key, status, note, priority, last_action_at, resolved, follow_up_at, follow_up_state, checklist_json, updated_at)
         VALUES (?, ?, '', 'medium', ?, ?, ?, ?, '{}', ?)`,
        [key(id), metaStatus, lastActionAt, resolved, followUpAt, followUpState, iso(0)],
      );
      await db.run(
        `INSERT INTO deal_states (match_key, state, state_changed_at, last_contact_at) VALUES (?, ?, ?, ?)`,
        [key(id), dealState, iso(0), dealState === 'new' ? null : iso(0)],
      );
    };

    // m1: čerstvá, čistý zisk 6600, vysoké skóre -> kandidát na alert.
    await ad('o-m1', 'nabidka', 8000, 'bazos_cz', iso(0), iso(0));
    await ad('d-m1', 'poptavka', 15000, 'bazos_cz', iso(-1), iso(0));
    await match('m1', 90, 'new', 0, iso(0), 'new');

    // m2: stará nabídka, nízká podobnost, fraud high, follow-up po splatnosti.
    await ad('o-m2', 'nabidka', 10000, 'bazos_cz', iso(-40), iso(-20));
    await ad('d-m2', 'poptavka', 12000, 'bazos_sk', iso(-2), iso(0));
    await match('m2', 50, 'contacted', 0, iso(-10), 'contacted', iso(-1), 'waiting');
    await db.run(
      `INSERT INTO followup_schedule (match_key, scheduled_at, status, template_type, channel, is_ai_generated)
       VALUES (?, ?, 'pending', 'gentle_reminder', 'bazos', 0)`,
      [key('m2'), iso(-1)],
    );
    await db.run(
      `INSERT INTO fraud_analysis_history (match_key, offer_url, demand_url, risk_level, risk_score, flags, recommendation, analyzed_at, is_resolved)
       VALUES (?, ?, ?, 'high', 80, '[]', 'avoid', ?, 0)`,
      [key('m2'), 'https://example.cz/o-m2', 'https://example.cz/d-m2', iso(0)],
    );

    // m3: malý čistý zisk 600, follow-up zítra (ne po splatnosti).
    await ad('o-m3', 'nabidka', 10000, 'bazos_sk', iso(-3), iso(0));
    await ad('d-m3', 'poptavka', 11000, 'bazos_sk', iso(-3), iso(0));
    await match('m3', 95, 'new', 0, iso(0), 'negotiating', iso(1), 'waiting');

    // m4: zastaralá shoda s velkým ziskem — do aktivních/TOP nepatří.
    await ad('o-m4', 'nabidka', 5000, 'bazos_cz', iso(0), iso(0));
    await ad('d-m4', 'poptavka', 20000, 'bazos_cz', iso(0), iso(0));
    await match('m4', 99, 'stale', 1, iso(0), 'new');

    // Nepárované inzeráty pro počty podle zdroje/typu.
    await ad('o-x1', 'nabidka', 9000, 'bazos_sk', iso(0), iso(0));
    await ad('d-x1', 'poptavka', 9000, 'jiny_zdroj', iso(0), iso(0));
  }, 60000);

  afterAll(async () => {
    await closeDbConnections();
  });

  it('G: REST digest jedním voláním (počty, TOP, alert kandidáti, pipeline, overdue)', async () => {
    const res = await request(app).get('/digest/summary');
    expect(res.status).toBe(200);
    const digest = res.body.digest;

    expect(digest.ads).toMatchObject({ total: 10, offers: 5, demands: 5, other: 0 });
    const bySource = Object.fromEntries(digest.ads.bySource.map((s: any) => [s.source, s]));
    expect(bySource.bazos_cz).toMatchObject({ total: 5, offers: 3, demands: 2 });
    expect(bySource.bazos_sk).toMatchObject({ total: 4, offers: 2, demands: 2 });
    expect(bySource.jiny_zdroj).toMatchObject({ total: 1, offers: 0, demands: 1 });

    expect(digest.matches).toEqual({ active: 3, total: 4 });

    // TOP podle čistého zisku, zastaralá m4 chybí.
    expect(digest.topMatches.map((m: any) => m.matchKey)).toEqual([key('m1'), key('m2'), key('m3')]);
    expect(digest.topMatches[0]).toMatchObject({
      expectedNetProfit: 6600, arbitrageScore: 7000, similarityScore: 90, staleRisk: 'low',
    });
    expect(digest.topMatches[0].overallScore).toBeGreaterThanOrEqual(70);
    expect(digest.topMatches[1].riskFlags).toEqual(
      expect.arrayContaining(['fraud_risk_high', 'stale_risk_high', 'low_similarity']),
    );
    expect(digest.topMatches[1]).toMatchObject({ offerAgeDays: 40, staleRisk: 'high' });

    // Kandidát na alert: čistý zisk >= 1500 a overallScore >= 70.
    // m2 má čistý zisk 1600, ale skóre pod prahem -> není kandidát.
    expect(digest.alertThresholds).toMatchObject({ minNetProfit: 1500, minScore: 70, scoreField: 'overallScore' });
    expect(digest.alertCandidatesCount).toBe(1);
    expect(digest.alertCandidates.map((m: any) => m.matchKey)).toEqual([key('m1')]);

    const pipeline = Object.fromEntries(digest.dealsPipeline.map((p: any) => [p.state, p.count]));
    expect(pipeline).toMatchObject({ new: 1, contacted: 1, negotiating: 1, completed: 0 });
    expect(digest.dealsPipeline).toHaveLength(8);

    expect(digest.followUps).toEqual({ overdueCount: 1, overdueScheduleCount: 1 });
  });

  it('G: limit má výchozí 5 a strop, nečíselný limit je 400', async () => {
    const limited = await request(app).get('/digest/summary?limit=2');
    expect(limited.body.digest.topMatches).toHaveLength(2);
    expect(limited.body.digest.limit).toBe(2);

    const capped = await request(app).get('/digest/summary?limit=999');
    expect(capped.body.digest.limit).toBe(50);
    expect(capped.body.digest.topMatches).toHaveLength(3);

    expect((await request(app).get('/digest/summary?limit=abc')).status).toBe(400);
  });

  it('G: MCP inzerty_digest_summary je R a vrací stejný tvar', async () => {
    const digestTool = tool(readTools, 'inzerty_digest_summary');
    expect(digestTool.risk).toBe('R');
    const digest: any = await digestTool.handler({ limit: 1 }, { scope: 'read' });
    expect(digest.topMatches).toHaveLength(1);
    expect(digest.matches.active).toBe(3);
    expect(digest.alertCandidatesCount).toBe(1);
  });

  it('C: seznam shod nese stáří a staleRisk aditivně', async () => {
    const res = await request(app).get('/matches/?limit=50');
    expect(res.status).toBe(200);
    const byKey = Object.fromEntries(res.body.matches.map((m: any) => [m.matchKey, m]));
    expect(byKey[key('m1')]).toMatchObject({
      offerAgeDays: 0, demandAgeDays: 1, offerLastSeenDaysAgo: 0, staleRisk: 'low',
    });
    expect(byKey[key('m2')]).toMatchObject({
      offerAgeDays: 40, offerLastSeenDaysAgo: 20, staleRisk: 'high',
    });
    // Původní pole zůstávají.
    expect(byKey[key('m1')].expectedNetProfit).toBeGreaterThan(0);
    expect(byKey[key('m1')].similarityScore).toBe(90);
  });

  it('E: REST contacted vytvoří follow-up +2 dny v obou reprezentacích, opakování ne', async () => {
    const matchKey = 'e1';
    const before = Date.now();
    const res = await request(app).post(`/deals/${matchKey}/state`).send({ state: 'contacted' });
    expect(res.status).toBe(200);
    expect(res.body.state.state).toBe('contacted');
    expect(res.body.followUpCreated).toBe(true);
    expect(res.body.autoFollowup.reason).toBe('created');
    const scheduledAt = new Date(res.body.autoFollowup.scheduledAt).getTime();
    expect(scheduledAt).toBeGreaterThanOrEqual(before + 2 * DAY - 5000);
    expect(scheduledAt).toBeLessThanOrEqual(Date.now() + 2 * DAY + 5000);

    const db = await getSqliteDb();
    const schedule = await db.all<any[]>(
      `SELECT * FROM followup_schedule WHERE match_key = ?`, [matchKey],
    );
    expect(schedule).toHaveLength(1);
    expect(schedule[0]).toMatchObject({ status: 'pending', scheduled_at: res.body.autoFollowup.scheduledAt });
    const meta = await db.get<any>(`SELECT * FROM match_meta WHERE match_key = ?`, [matchKey]);
    expect(meta).toMatchObject({
      follow_up_at: res.body.autoFollowup.scheduledAt, follow_up_state: 'waiting',
    });

    const again = await request(app).post(`/deals/${matchKey}/state`).send({ state: 'contacted' });
    expect(again.body.followUpCreated).toBe(false);
    expect(again.body.autoFollowup.reason).toBe('open_followup_exists');
    const after = await db.all<any[]>(
      `SELECT * FROM followup_schedule WHERE match_key = ?`, [matchKey],
    );
    expect(after).toHaveLength(1);
  });

  it('E: MCP inzerty_deals_set_state dělá totéž a hlásí followUpCreated', async () => {
    const setState = tool(writeTools, 'inzerty_deals_set_state');
    expect(setState.risk).toBe('W');
    const first: any = await setState.handler(
      { matchKey: 'e2', state: 'contacted' }, { scope: 'write' },
    );
    expect(first.success).toBe(true);
    expect(first.followUpCreated).toBe(true);
    const second: any = await setState.handler(
      { matchKey: 'e2', state: 'contacted' }, { scope: 'write' },
    );
    expect(second.followUpCreated).toBe(false);
    expect(second.autoFollowup.reason).toBe('open_followup_exists');
  });

  it('E: jiný stav follow-up nevytvoří; otevřený meta follow-up brání novému; uzavřený ne', async () => {
    const db = await getSqliteDb();

    const negotiating = await request(app).post('/deals/e3/state').send({ state: 'negotiating' });
    expect(negotiating.body.followUpCreated).toBe(false);
    expect(negotiating.body.autoFollowup.reason).toBe('state_not_contacted');
    expect(await db.all<any[]>(`SELECT * FROM followup_schedule WHERE match_key = 'e3'`)).toHaveLength(0);

    // Otevřený jen v match_meta (bez schedule řádku) -> nový nevznikne.
    await request(app).post('/deals/e4/state').send({ state: 'new' });
    await db.run(
      `UPDATE match_meta SET follow_up_at = ?, follow_up_state = 'waiting' WHERE match_key = 'e4'`,
      [iso(3)],
    );
    const blocked = await request(app).post('/deals/e4/state').send({ state: 'contacted' });
    expect(blocked.body.followUpCreated).toBe(false);
    expect(await db.all<any[]>(`SELECT * FROM followup_schedule WHERE match_key = 'e4'`)).toHaveLength(0);

    // Uzavřený (sent + done) -> nový follow-up vznikne, starý zůstává.
    await request(app).post('/deals/e5/state').send({ state: 'new' });
    await db.run(
      `UPDATE match_meta SET follow_up_at = ?, follow_up_state = 'done' WHERE match_key = 'e5'`,
      [iso(-5)],
    );
    await db.run(
      `INSERT INTO followup_schedule (match_key, scheduled_at, sent_at, status) VALUES ('e5', ?, ?, 'sent')`,
      [iso(-5), iso(-5)],
    );
    const created = await request(app).post('/deals/e5/state').send({ state: 'contacted' });
    expect(created.body.followUpCreated).toBe(true);
    const rows = await db.all<any[]>(
      `SELECT status FROM followup_schedule WHERE match_key = 'e5' ORDER BY id`,
    );
    expect(rows.map((r) => r.status)).toEqual(['sent', 'pending']);
  });
});
