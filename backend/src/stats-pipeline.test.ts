import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initDb, getDailyMetaStats, getDealPipeline } from './database.js';
import { getSqliteDb, closeDbConnections } from './database/connection.js';
import { getDealsBoard } from './controllers/deals.controller.js';

/**
 * Sjednocená definice aktivní shody (status != 'stale', resolved = 0)
 * ve statistikách i pipeline obchodů. Denní čísla (newCount apod.)
 * jsou podle last_action_at = dnes, activeCount je celkový počet
 * aktivních shod — proto se newCount nerovná activeCount.
 */
describe('Statistiky a pipeline: aktivní vs zastaralé shody', () => {
  const today = new Date().toISOString();
  const old = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();

  // [id, meta status, resolved, last_action_at, deal state, last_contact_at]
  const seed: Array<[string, string | null, number, string, string, string | null]> = [
    ['a', 'new', 0, today, 'new', null], // aktivní, nová dnes
    ['b', 'new', 0, old, 'new', null], // aktivní, nová před 3 dny
    ['c', 'stale', 1, today, 'new', null], // zastaralá — nikam se nepočítá
    ['d', 'closed', 1, today, 'completed', today], // uzavřená dnes, terminální stav zůstává
    ['e', 'contacted', 0, today, 'contacted', today], // aktivní, kontaktovaná dnes
    ['f', 'new', 1, today, 'new', null], // ručně vyřešená — ne aktivní, ne pipeline
    ['g', null, 0, today, 'new', null], // bez meta = aktivní 'new'
  ];

  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-stats-')), 'test.db');
    await initDb();
    const db = await getSqliteDb();
    // 'g' simuluje legacy shodu bez meta (FK deal_states -> match_meta by jinak bránila seedu).
    await db.exec('PRAGMA foreign_keys = OFF');
    for (const [id, status, resolved, lastAction, dealState, lastContact] of seed) {
      await db.run(
        `INSERT INTO ads (id, title, price, url, brand, ad_type) VALUES (?, ?, '10000', ?, 'Apple', 'nabidka')`,
        [`o-${id}`, `Nabídka ${id}`, `https://example.cz/o-${id}`],
      );
      await db.run(
        `INSERT INTO ads (id, title, price, url, brand, ad_type) VALUES (?, ?, '15000', ?, 'Apple', 'poptavka')`,
        [`d-${id}`, `Poptávka ${id}`, `https://example.cz/d-${id}`],
      );
      await db.run(
        `INSERT INTO matches (offer_id, demand_id, similarity_score, is_ai_match, created_at) VALUES (?, ?, 90, 0, ?)`,
        [`o-${id}`, `d-${id}`, today],
      );
      const matchKey = `https://example.cz/o-${id}__https://example.cz/d-${id}`;
      if (status !== null) {
        await db.run(
          `INSERT INTO match_meta (match_key, status, note, priority, last_action_at, resolved, follow_up_at, follow_up_state, checklist_json, updated_at)
           VALUES (?, ?, '', 'medium', ?, ?, '', 'none', '{}', ?)`,
          [matchKey, status, lastAction, resolved, today],
        );
      }
      await db.run(
        `INSERT INTO deal_states (match_key, state, state_changed_at, last_contact_at) VALUES (?, ?, ?, ?)`,
        [matchKey, dealState, today, lastContact],
      );
    }
    await db.exec('PRAGMA foreign_keys = ON');
  }, 60000);

  afterAll(async () => {
    await closeDbConnections();
  });

  it('denní statistika nepočítá zastaralé ani vyřešené, activeCount je celkem', async () => {
    const stats = await getDailyMetaStats();
    expect(stats.newCount).toBe(1); // jen 'a' (b je stará, c stale, f resolved)
    expect(stats.contactedCount).toBe(1); // 'e'
    expect(stats.closedCount).toBe(2); // 'd' + 'f', ne stale 'c'
    expect(stats.activeCount).toBe(4); // a, b, e, g
  });

  it('pipeline nepočítá zastaralé/vyřešené shody, terminální stavy zůstávají', async () => {
    const pipeline = await getDealPipeline();
    const byState = Object.fromEntries(pipeline.map((item) => [item.state, item]));
    expect(byState.new.count).toBe(3); // a, b, g (ne c, ne f)
    expect(byState.new.contactedCount).toBe(0);
    expect(byState.contacted.count).toBe(1); // e
    expect(byState.contacted.contactedCount).toBe(1);
    expect(byState.completed.count).toBe(1); // d i přes resolved meta
    expect(byState.completed.contactedCount).toBe(1);
  });

  it('deska obchodů používá stejnou definici jako pipeline', async () => {
    const board = await getDealsBoard();
    const keys = board.map((row) => row.match_key);
    expect(keys).toHaveLength(5); // a, b, d, e, g
    expect(keys.some((key: string) => key.includes('o-c__'))).toBe(false);
    expect(keys.some((key: string) => key.includes('o-f__'))).toBe(false);
  });
});
