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
 * Clear all data from database
 */
export const clearDatabase = async (): Promise<void> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    await pool.query('TRUNCATE TABLE matches, match_meta, scrape_checkpoints, conversations, ads RESTART IDENTITY CASCADE');
    return;
  }

  const db = await getSqliteDb();
  
  // Disable foreign keys temporarily
  await db.exec('PRAGMA foreign_keys = OFF');
  
  // Delete all data
  await db.exec('DELETE FROM matches');
  await db.exec('DELETE FROM match_meta');
  await db.exec('DELETE FROM scrape_checkpoints');
  await db.exec('DELETE FROM conversations');
  await db.exec('DELETE FROM deal_states');
  await db.exec('DELETE FROM followup_schedule');
  await db.exec('DELETE FROM fraud_flags');
  await db.exec('DELETE FROM seller_watchlist');
  await db.exec('DELETE FROM negotiation_history');
  await db.exec('DELETE FROM deal_analytics');
  await db.exec('DELETE FROM priority_settings');
  await db.exec('DELETE FROM alert_settings');
  await db.exec('DELETE FROM export_settings');
  await db.exec('DELETE FROM negotiation_settings');
  await db.exec('DELETE FROM fraud_analysis_history');
  await db.exec('DELETE FROM email_settings');
  await db.exec('DELETE FROM email_templates');
  await db.exec('DELETE FROM message_templates');
  await db.exec('DELETE FROM ads');

  await db.exec(`INSERT OR IGNORE INTO priority_settings (id, enabled, auto_sort_matches, highlight_top_priority, min_priority_score, notification_threshold, sort_order)
    VALUES (1, 0, 1, 1, 50, 80, 'sestupně')`);
  await db.exec(`INSERT OR IGNORE INTO alert_settings (id, telegram_bot_token, telegram_chat_id, email_webhook_url, discord_webhook_url, min_profit, min_score, enabled, auto_send_after_compare)
    VALUES (1, '', '', '', '', 1500, 70, 0, 1)`);
  await db.exec(`INSERT OR IGNORE INTO export_settings (id, api_key, spreadsheet_id, sheet_name, webhook_url, use_webhook)
    VALUES (1, '', '', 'Arbitráže', '', 0)`);
  await db.exec(`INSERT OR IGNORE INTO negotiation_settings (id, enabled, min_profit, max_discount_percent, auto_accept_threshold, max_auto_negotiations, require_manual_final)
    VALUES (1, 0, 1000, 30, 5000, 3, 1)`);
  
  // Re-enable foreign keys
  await db.exec('PRAGMA foreign_keys = ON');
  
  // Vacuum to reclaim space
  await db.exec('VACUUM');
};
