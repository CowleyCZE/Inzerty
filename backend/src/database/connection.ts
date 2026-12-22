/**
 * Database Connection Management
 * 
 * Handles connections to SQLite and PostgreSQL databases
 */

import path from 'path';
import { fileURLToPath } from 'url';
import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type DbClient = 'sqlite' | 'postgres';

/**
 * Výběr databázového klienta z env. PostgreSQL je experimentální režim
 * (bez živého ověření a integračních testů) — výchozí a podporovaná je
 * SQLite. Jen přesná hodnota `postgres` přepne na PostgreSQL, cokoli
 * jiného (včetně prázdné hodnoty) znamená SQLite.
 */
export const resolveDbClient = (env: NodeJS.ProcessEnv = process.env): DbClient =>
  env.DB_CLIENT === 'postgres' ? 'postgres' : 'sqlite';

/** Connection string pro PostgreSQL; bez DATABASE_URL poctivě selže. */
export const getPgConnectionString = (env: NodeJS.ProcessEnv = process.env): string => {
  if (!env.DATABASE_URL) throw new Error('DB_CLIENT=postgres vyžaduje DATABASE_URL v backend/.env.');
  return env.DATABASE_URL;
};

const DB_CLIENT: DbClient = resolveDbClient();

let sqliteDb: Database | null = null;
let postgresPool: any = null;

/**
 * Get SQLite database connection
 */
export const getSqliteDb = async (): Promise<Database> => {
  if (sqliteDb) return sqliteDb;

  const filename = getSqlitePath();
  const fs = await import('node:fs');
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  sqliteDb = await open({ filename, driver: sqlite3.Database });

  await sqliteDb.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  return sqliteDb;
};

/**
 * Get PostgreSQL connection pool
 */
export const getPgPool = (): any => {
  if (postgresPool) return postgresPool;

  let Pool: any;
  try {
    ({ Pool } = require('pg'));
  } catch (error) {
    throw new Error('PostgreSQL mode requires the "pg" package to be installed.');
  }

  postgresPool = new Pool({
    connectionString: getPgConnectionString(),
  });
  return postgresPool;
};

/**
 * Check if using PostgreSQL
 */
export const usingPostgres = (): boolean => DB_CLIENT === 'postgres';

/**
 * Check if using SQLite
 */
export const usingSqlite = (): boolean => DB_CLIENT === 'sqlite';

/**
 * Get current database client type
 */
export const getDbClient = (): DbClient => DB_CLIENT;

/**
 * Close all database connections
 */
export const closeDbConnections = async (): Promise<void> => {
  if (sqliteDb) {
    await sqliteDb.close();
    sqliteDb = null;
  }
  if (postgresPool) {
    await postgresPool.end();
    postgresPool = null;
  }
};

/** Cesta k SQLite souboru (SQLITE_PATH, výchozí backend/inzerty.db). */
export const getSqlitePath = (): string =>
  process.env.SQLITE_PATH ? path.resolve(process.env.SQLITE_PATH) : path.join(__dirname, '..', '..', 'inzerty.db');

/** Záloha SQLite souboru do backend/backups/ (jen SQLite režim). Vrací cestu, nebo null. */
export const backupSqliteDb = async (): Promise<string | null> => {
  if (usingPostgres()) return null;
  const fs = await import('node:fs');
  const src = getSqlitePath();
  if (!fs.existsSync(src)) return null;
  const dir = process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : path.join(__dirname, '..', '..', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `inzerty-${stamp}.db`);
  // WAL: checkpoint před kopií, aby záloha obsahovala i nedávné zápisy.
  try { const db = await getSqliteDb(); await db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* kopie i bez checkpointu */ }
  fs.copyFileSync(src, dest);
  return dest;
};
