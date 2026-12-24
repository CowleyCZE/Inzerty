/**
 * Database Initialization
 *
 * Creates database tables and runs initial setup
 */

import { getSqliteDb, getPgPool, usingPostgres } from './connection.js';
import { POSTGRES_SCHEMA, SQLITE_SCHEMA, POSTGRES_COLUMN_MIGRATIONS, SQLITE_COLUMN_MIGRATIONS } from './schema.js';

let isInitialized = false;

const EXTRA_TABLES = [
  `CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL, progress INTEGER DEFAULT 0, message TEXT, params_json TEXT, result_json TEXT, error TEXT, cancel_requested INTEGER DEFAULT 0, created_at TEXT, started_at TEXT, finished_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, title TEXT, message TEXT, data_json TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT NOT NULL, detail_json TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS runtime_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT, message TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS mcp_idempotency (key TEXT PRIMARY KEY, tool TEXT NOT NULL, result_json TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS mcp_confirmations (token_hash TEXT PRIMARY KEY, tool TEXT NOT NULL, args_json TEXT, expires_at TEXT, used INTEGER DEFAULT 0, created_at TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_calendar_events_unique ON calendar_events(match_key, event_type, start_at)`,
];
const EXTRA_TABLES_PG = [
  `CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMPTZ)`,
  `CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL, progress INTEGER DEFAULT 0, message TEXT, params_json TEXT, result_json TEXT, error TEXT, cancel_requested INTEGER DEFAULT 0, created_at TEXT, started_at TEXT, finished_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS events (id BIGSERIAL PRIMARY KEY, type TEXT NOT NULL, title TEXT, message TEXT, data_json TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS audit_log (id BIGSERIAL PRIMARY KEY, actor TEXT, action TEXT NOT NULL, detail_json TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS runtime_logs (id BIGSERIAL PRIMARY KEY, level TEXT, message TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS mcp_idempotency (key TEXT PRIMARY KEY, tool TEXT NOT NULL, result_json TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS mcp_confirmations (token_hash TEXT PRIMARY KEY, tool TEXT NOT NULL, args_json TEXT, expires_at TEXT, used INTEGER DEFAULT 0, created_at TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_calendar_events_unique ON calendar_events(match_key, event_type, start_at)`,
];
let pgVectorReady = false;

/**
 * Initialize database tables
 */
export const initDb = async (): Promise<void> => {
  if (isInitialized) return;

  if (usingPostgres()) {
    const pool = getPgPool();

    // Execute PostgreSQL schema
    await pool.query(POSTGRES_SCHEMA);

    // Apply column migrations
    for (const migration of POSTGRES_COLUMN_MIGRATIONS) {
      try {
        await pool.query(migration);
      } catch (error: any) {
        // Ignore "already exists" errors
        if (!error.message.includes('already exists')) {
          console.error('Migration error:', error.message.substring(0, 100));
        }
      }
    }

    for (const ddl of EXTRA_TABLES_PG) await pool.query(ddl);

    // Check if pgvector is available (dotaz uspěje i bez extension —
    // rozhoduje počet vrácených řádků, ne absence chyby)
    try {
      const ext = await pool.query('SELECT * FROM pg_extension WHERE extname = \'vector\'');
      pgVectorReady = (ext.rows?.length ?? 0) > 0;
    } catch {
      pgVectorReady = false;
    }
  } else {
    const db = await getSqliteDb();

    // Simple approach: execute each line that contains CREATE TABLE or CREATE INDEX
    const lines = SQLITE_SCHEMA.split('\n');
    let currentStatement = '';

    for (const line of lines) {
      currentStatement += line + '\n';

      // If line ends with semicolon, execute the statement
      if (line.trim().endsWith(';')) {
        try {
          await db.exec(currentStatement);
        } catch (error: any) {
          // Ignore "already exists" errors
          if (!error.message.includes('already exists')) {
            console.error('Error executing statement:', error.message.substring(0, 100));
          }
        }
        currentStatement = '';
      }
    }

    for (const ddl of EXTRA_TABLES) await db.exec(ddl);

    // Apply SQLite column migrations
    const tableName = 'ads';
    const existingColumns = await db.all<{ name: string }[]>(`PRAGMA table_info(${tableName})`);
    const existingColumnNames = new Set(existingColumns.map(col => col.name));

    for (const migration of SQLITE_COLUMN_MIGRATIONS) {
      if (!existingColumnNames.has(migration.name)) {
        try {
          await db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${migration.ddl}`);
        } catch (error: any) {
          console.error('SQLite migration error:', error.message.substring(0, 100));
        }
      }
    }
  }

  isInitialized = true;
};

/**
 * Check if pgvector is available (PostgreSQL only)
 */
export const isPgVectorAvailable = (): boolean => {
  return usingPostgres() && pgVectorReady;
};

/**
 * Clear all data from database
 */
export const clearDatabase = async (): Promise<void> => {
  // Mažou se jen data obchodů; nastavení, šablony a konfigurace zůstávají (stejně pro SQLite i PG).
  const dataTables = [
    'matches', 'match_meta', 'scrape_checkpoints', 'conversations', 'deal_states',
    'followup_schedule', 'fraud_flags', 'seller_watchlist', 'negotiation_history',
    'deal_analytics', 'fraud_analysis_history', 'calendar_events', 'meeting_feedback',
    'jobs', 'events', 'ad_price_history', 'ads',
  ];
  if (usingPostgres()) {
    const pool = getPgPool();
    await pool.query(`TRUNCATE TABLE ${dataTables.join(', ')} RESTART IDENTITY CASCADE`);
    return;
  }
  const db = await getSqliteDb();
  await db.exec('PRAGMA foreign_keys = OFF');
  try {
    await db.exec('BEGIN');
    for (const table of dataTables) {
      try { await db.exec(`DELETE FROM ${table}`); } catch { /* tabulka nemusí existovat ve staré DB */ }
    }
    await db.exec('COMMIT');
  } catch (error) {
    try { await db.exec('ROLLBACK'); } catch { /* noop */ }
    throw error;
  } finally {
    await db.exec('PRAGMA foreign_keys = ON');
  }
  await db.exec('VACUUM');
};
