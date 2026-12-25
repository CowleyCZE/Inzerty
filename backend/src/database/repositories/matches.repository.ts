/**
 * Matches Repository
 * 
 * Database operations for 'matches', 'match_meta' and related tables
 */

import { getSqliteDb } from '../connection.js';
import type { MatchRow, MatchMetaRow } from '../types.js';

export interface MatchInput {
  offerId: string;
  demandId: string;
  similarityScore: number;
  isAiMatch: boolean;
}

export interface MatchMetaInput {
  matchKey: string;
  status?: string;
  note?: string;
  priority?: string;
  lastActionAt?: string;
  resolved?: boolean;
  followUpAt?: string;
  followUpState?: string;
  checklist?: Record<string, any>;
}

export interface FollowUpFilter {
  from?: string;
  to?: string;
  state?: string;
  overdue?: boolean;
}

export interface FollowUpResult {
  match_key: string;
  follow_up_at: string;
  follow_up_state: string;
  status: string;
  priority: string;
  note: string;
  offer_title?: string;
  demand_title?: string;
  profit?: number;
}

/**
 * Uloží/aktualizuje shodu. Vrací 'inserted' pro novou a 'updated' pro
 * existující shodu (similarity se přepočítává při každém porovnání —
 * dřív SQLite INSERT OR IGNORE nechával starou hodnotu navždy).
 */
export const saveMatch = async (offerId: string, demandId: string, score: number, isAi: boolean): Promise<'inserted' | 'updated'> => {
  const createdAt = new Date().toISOString();

  

  const db = await getSqliteDb();
  try {
    // Disable foreign key checks temporarily
    await db.exec('PRAGMA foreign_keys = OFF');
    
    const existing = await db.get('SELECT 1 AS x FROM matches WHERE offer_id = ? AND demand_id = ?', [offerId, demandId]);
    await db.run(
      `INSERT INTO matches (offer_id, demand_id, similarity_score, is_ai_match, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(offer_id, demand_id) DO UPDATE SET
        similarity_score = excluded.similarity_score,
        is_ai_match = excluded.is_ai_match`,
      [offerId, demandId, score, isAi ? 1 : 0, createdAt],
    );

    // Re-enable foreign key checks
    await db.exec('PRAGMA foreign_keys = ON');
    return existing ? 'updated' : 'inserted';
  } catch (error: any) {
    // Re-enable foreign key checks on error
    await db.exec('PRAGMA foreign_keys = ON');
    
    // Ignore foreign key constraint errors
    if (!error.message.includes('FOREIGN KEY constraint failed')) {
      throw error;
    }
    console.warn(`Match saved but ads not found: ${offerId}, ${demandId}`);
    return 'inserted';
  }
};

/**
 * Uloží metadata shody. Volání jen s matchKey (zajištění FK záznamu)
 * existující meta NEPŘEPISUJE — dřív každé porovnání resetovalo status,
 * poznámku, prioritu i resolved na výchozí hodnoty. Při zadání konkrétních
 * polí se aktualizují jen ta zadaná.
 */
export const saveMatchMeta = async (payload: MatchMetaInput): Promise<void> => {
  const now = new Date().toISOString();
  const fields: Array<[string, any]> = [];
  if (payload.status !== undefined) fields.push(['status', payload.status]);
  if (payload.note !== undefined) fields.push(['note', payload.note]);
  if (payload.priority !== undefined) fields.push(['priority', payload.priority]);
  if (payload.lastActionAt !== undefined) fields.push(['last_action_at', payload.lastActionAt]);
  if (payload.resolved !== undefined) fields.push(['resolved', payload.resolved]);
  if (payload.followUpAt !== undefined) fields.push(['follow_up_at', payload.followUpAt]);
  if (payload.followUpState !== undefined) fields.push(['follow_up_state', payload.followUpState]);
  if (payload.checklist !== undefined) fields.push(['checklist_json', JSON.stringify(payload.checklist)]);

  

  const db = await getSqliteDb();
  await db.run(
    `INSERT OR IGNORE INTO match_meta (match_key, status, note, priority, last_action_at, resolved, follow_up_at, follow_up_state, checklist_json, updated_at)
     VALUES (?, 'new', '', 'medium', ?, 0, '', 'none', '{}', ?)`,
    [payload.matchKey, now, now],
  );
  if (fields.length > 0) {
    const sets = fields.map(([col]) => `${col} = ?`).join(', ');
    const values = fields.map(([col, v]) => (col === 'resolved' ? (v ? 1 : 0) : v));
    await db.run(
      `UPDATE match_meta SET ${sets}, updated_at = ? WHERE match_key = ?`,
      [...values, now, payload.matchKey],
    );
  }
};

export interface ExistingMatch {
  matchKey: string;
  offerId: string;
  demandId: string;
  status: string;
  resolved: boolean;
  note: string;
}

/** Existující shody s meta pro detekci zastaralých při porovnání. */
export const getExistingMatches = async (): Promise<ExistingMatch[]> => {
  const sql = `
    SELECT (COALESCE(a1.url,a1.id) || '__' || COALESCE(a2.url,a2.id)) AS match_key,
      m.offer_id, m.demand_id,
      COALESCE(mm.status, 'new') AS status,
      COALESCE(mm.resolved, ${'false'}) AS resolved,
      COALESCE(mm.note, '') AS note
    FROM matches m
    JOIN ads a1 ON a1.id = m.offer_id
    JOIN ads a2 ON a2.id = m.demand_id
    LEFT JOIN match_meta mm ON mm.match_key = (COALESCE(a1.url,a1.id) || '__' || COALESCE(a2.url,a2.id))`;
  
  const db = await getSqliteDb();
  const rows = await db.all<any[]>(sql);
  return rows.map((r) => ({
    matchKey: r.match_key, offerId: r.offer_id, demandId: r.demand_id,
    status: r.status, resolved: !!r.resolved, note: r.note || '',
  }));
};

/**
 * Označí shodu jako zastaralou (status='stale', resolved=1), ale jen když
 * je stále ve stavu 'new' — ručně kontaktovaná/uzavřená shoda se nikdy
 * neztratí. Záznam v matches i meta zůstává pro historii.
 */
export const markMatchStale = async (matchKey: string): Promise<boolean> => {
  const now = new Date().toISOString();
  
  const db = await getSqliteDb();
  await db.run(
    `INSERT OR IGNORE INTO match_meta (match_key, status, note, priority, last_action_at, resolved, follow_up_at, follow_up_state, checklist_json, updated_at)
     VALUES (?, 'new', '', 'medium', ?, 0, '', 'none', '{}', ?)`,
    [matchKey, now, now],
  );
  const res = await db.run(
    `UPDATE match_meta SET status = 'stale', resolved = 1, updated_at = ?
     WHERE match_key = ? AND status = 'new' AND resolved = 0`,
    [now, matchKey],
  );
  return (res.changes ?? 0) > 0;
};

/**
 * Get all match metadata
 */
export const getAllMatchMeta = async (): Promise<MatchMetaRow[]> => {
  
  
  const db = await getSqliteDb();
  return db.all<MatchMetaRow[]>('SELECT * FROM match_meta');
};

/**
 * Get resolved match keys
 */
export const getResolvedMatchKeys = async (): Promise<string[]> => {
  
  
  const db = await getSqliteDb();
  const rows = await db.all<{ match_key: string }[]>('SELECT match_key FROM match_meta WHERE resolved = 1');
  return rows.map(r => r.match_key);
};

/**
 * Get previously seen match keys
 */
export const getPreviouslySeenMatchKeys = async (): Promise<string[]> => {
  
  
  const db = await getSqliteDb();
  const rows = await db.all<{ match_key: string }[]>(`
    SELECT DISTINCT match_key FROM (
      SELECT match_key FROM match_meta
      UNION
      SELECT (COALESCE(a1.url,a1.id) || '__' || COALESCE(a2.url,a2.id)) AS match_key FROM matches m JOIN ads a1 ON a1.id=m.offer_id JOIN ads a2 ON a2.id=m.demand_id
    )
  `);
  return rows.map(r => r.match_key);
};

/**
 * Mark matches as seen
 */
export const markMatchesAsSeen = async (matchKeys: string[]): Promise<number> => {
  const now = new Date().toISOString();
  let count = 0;

  

  const db = await getSqliteDb();
  for (const key of matchKeys) {
    await db.run(`
      INSERT OR IGNORE INTO match_meta (match_key, status, note, priority, last_action_at, resolved, follow_up_at, follow_up_state, checklist_json, updated_at)
      VALUES (?, 'new', '', 'medium', ?, 0, '', 'none', '{}', ?)
    `, [key, now, now]);
    count++;
  }
  return count;
};

/**
 * Bulk update matches
 */
export const bulkUpdateMatches = async (
  matchKeys: string[],
  updates: { resolved?: boolean; status?: string; priority?: string }
): Promise<number> => {
  const now = new Date().toISOString();

  

  const db = await getSqliteDb();
  const setClauses: string[] = ['updated_at = ?'];
  const values: any[] = [now];

  if (typeof updates.resolved === 'boolean') {
    setClauses.push(`resolved = ?`);
    values.push(updates.resolved ? 1 : 0);
  }
  if (typeof updates.status === 'string') {
    setClauses.push(`status = ?`);
    values.push(updates.status);
  }
  if (typeof updates.priority === 'string') {
    setClauses.push(`priority = ?`);
    values.push(updates.priority);
  }

  for (const key of matchKeys) {
    await db.run(`
      UPDATE match_meta
      SET ${setClauses.join(', ')}
      WHERE match_key = ?
    `, [...values, key]);
  }
  return matchKeys.length;
};

/**
 * Get follow-ups with filters
 */
export const getFollowUps = async (options: FollowUpFilter = {}): Promise<FollowUpResult[]> => {
  const today = new Date().toISOString().slice(0, 10);
  const from = options.from || today;
  const to = options.to || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  

  const db = await getSqliteDb();

  let query = `
    SELECT
      mm.match_key,
      mm.follow_up_at,
      mm.follow_up_state,
      mm.status,
      mm.priority,
      mm.note,
      a1.title as offer_title,
      a2.title as demand_title,
      (CAST(a2.price_value AS INTEGER) - CAST(a1.price_value AS INTEGER)) as profit
    FROM match_meta mm
    LEFT JOIN matches m ON EXISTS (SELECT 1 FROM ads x1 JOIN ads x2 ON x2.id = m.demand_id WHERE x1.id = m.offer_id AND ((COALESCE(x1.url,x1.id) || '__' || COALESCE(x2.url,x2.id)) = mm.match_key OR (m.offer_id || '__' || m.demand_id) = mm.match_key))
    LEFT JOIN ads a1 ON a1.id = m.offer_id
    LEFT JOIN ads a2 ON a2.id = m.demand_id
    WHERE mm.follow_up_at IS NOT NULL
      AND mm.follow_up_at != ''
      AND mm.resolved = 0
  `;

  const params: any[] = [];
  const conditions: string[] = [];

  if (options.overdue) {
    conditions.push(`mm.follow_up_at < datetime('now')`);
  } else {
    conditions.push(`mm.follow_up_at >= ?`);
    params.push(from);
    conditions.push(`mm.follow_up_at <= ?`);
    params.push(to);
  }

  if (options.state && options.state !== 'none') {
    conditions.push(`mm.follow_up_state = ?`);
    params.push(options.state);
  }

  if (conditions.length > 0) {
    query += ' AND ' + conditions.join(' AND ');
  }

  query += ' ORDER BY mm.follow_up_at ASC';

  return db.all<FollowUpResult[]>(query, params);
};

/**
 * Get match metadata by key
 */
export const getMatchMetaByKey = async (matchKey: string): Promise<MatchMetaRow | null> => {
  
  
  const db = await getSqliteDb();
  const row = await db.get<MatchMetaRow>('SELECT * FROM match_meta WHERE match_key = ?', [matchKey]);
  return row !== undefined ? row : null;
};

/**
 * Denní statistika metadat shod + celkový počet aktivních shod.
 *
 * Definice aktivní shody (sjednocená s pipeline obchodů): záznam v
 * `matches`, jehož meta není zastaralé (status != 'stale') a není
 * vyřešené (resolved = 0); chybějící meta = aktivní 'new'.
 *
 * newCount/contactedCount/closedCount jsou záměrně DENNÍ čísla (podle
 * last_action_at = dnes), proto se newCount nerovná počtu aktivních
 * shod — ten vrací activeCount. Zastaralé shody se nepočítají nikam:
 * 'stale' není 'new'/'contacted' a z closedCount jsou vyloučené
 * explicitně (markMatchStale nastavuje resolved = 1).
 */
export const getDailyMetaStats = async (): Promise<{
  newCount: number; contactedCount: number; closedCount: number; activeCount: number;
}> => {
  const today = new Date().toISOString().slice(0, 10);

  

  const db = await getSqliteDb();
  const newRes = await db.get<{ count: number }>(
    "SELECT COUNT(*) as count FROM match_meta WHERE DATE(last_action_at) = ? AND status = 'new' AND COALESCE(resolved, 0) = 0",
    [today],
  );
  const contactedRes = await db.get<{ count: number }>(
    "SELECT COUNT(*) as count FROM match_meta WHERE DATE(last_action_at) = ? AND status = 'contacted' AND COALESCE(resolved, 0) = 0",
    [today],
  );
  const closedRes = await db.get<{ count: number }>(
    "SELECT COUNT(*) as count FROM match_meta WHERE DATE(last_action_at) = ? AND resolved = 1 AND COALESCE(status, '') <> 'stale'",
    [today],
  );
  const activeRes = await db.get<{ count: number }>(
    `SELECT COUNT(*) as count FROM matches m
     JOIN ads a1 ON a1.id = m.offer_id
     JOIN ads a2 ON a2.id = m.demand_id
     LEFT JOIN match_meta mm ON mm.match_key = (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id))
     WHERE COALESCE(mm.status, 'new') <> 'stale' AND COALESCE(mm.resolved, 0) = 0`,
  );

  return {
    newCount: newRes?.count || 0,
    contactedCount: contactedRes?.count || 0,
    closedCount: closedRes?.count || 0,
    activeCount: activeRes?.count || 0,
  };
};
