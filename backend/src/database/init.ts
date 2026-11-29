/**
 * Database Initialization
 *
 * Creates database tables and runs initial setup
 */

import { getSqliteDb, getPgPool, usingPostgres } from './connection.js';
import { POSTGRES_SCHEMA, SQLITE_SCHEMA, POSTGRES_COLUMN_MIGRATIONS, SQLITE_COLUMN_MIGRATIONS } from './schema.js';

let isInitialized = false;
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

    // Check if pgvector is available
    try {
      await pool.query('SELECT * FROM pg_extension WHERE extname = \'vector\'');
      pgVectorReady = true;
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
 * Data tables shared by SQLite and PostgreSQL for clearDatabase.
 * Nastavení, šablony a váhy uživatele se mazat nesmí.
 */
const DATA_TABLES = [
  'ads',
  'matches',
  'scrape_checkpoints',
  'match_meta',
  'conversations',
  'deal_states',
  'followup_schedule',
  'fraud_flags',
  'seller_watchlist',
  'negotiation_history',
  'deal_analytics',
  'email_notifications_log',
  'calendar_events',
  'meeting_feedback',
  'ml_models',
  'negotiation_patterns',
  'market_trends',
  'seller_reputation',
  'fraud_analysis_history',
];

/**
 * Clear all data from database (nastavení a šablony zůstávají zachovány)
 */
export const clearDatabase = async (): Promise<void> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    await pool.query(`TRUNCATE TABLE ${DATA_TABLES.join(', ')} RESTART IDENTITY CASCADE`);
    return;
  }

  const db = await getSqliteDb();

  // Disable foreign keys temporarily
  await db.exec('PRAGMA foreign_keys = OFF');

  try {
    await db.exec('BEGIN TRANSACTION');
    for (const table of DATA_TABLES) {
      await db.exec(`DELETE FROM ${table}`);
    }
    await db.exec('COMMIT');
  } catch (error) {
    await db.exec('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await db.exec('PRAGMA foreign_keys = ON');
  }

  await db.exec(`INSERT OR IGNORE INTO priority_settings (id, enabled, auto_sort_matches, highlight_top_priority, min_priority_score, notification_threshold, sort_order)
    VALUES (1, 0, 1, 1, 50, 80, 'sestupně')`);
  await db.exec(`INSERT OR IGNORE INTO alert_settings (id, telegram_bot_token, telegram_chat_id, email_webhook_url, discord_webhook_url, min_profit, min_score, enabled, auto_send_after_compare)
    VALUES (1, '', '', '', '', 1500, 70, 0, 1)`);
  await db.exec(`INSERT OR IGNORE INTO export_settings (id, api_key, spreadsheet_id, sheet_name, webhook_url, use_webhook)
    VALUES (1, '', '', 'Arbitráže', '', 0)`);
  await db.exec(`INSERT OR IGNORE INTO negotiation_settings (id, enabled, min_profit, max_discount_percent, auto_accept_threshold, max_auto_negotiations, require_manual_final)
    VALUES (1, 0, 1000, 30, 5000, 3, 1)`);

  // Vacuum to reclaim space
  await db.exec('VACUUM');
};
