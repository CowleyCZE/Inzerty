/**
 * Připojení k databázi — jen SQLite (PostgreSQL režim odstraněn
 * v auditu 2026-12-25, bod 9).
 */
import path from 'path';
import { fileURLToPath } from 'url';
import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let sqliteDb: Database | null = null;
let legacyEnvWarned = false;

/**
 * Zbytkové DB_CLIENT/DATABASE_URL v lokálním .env po odstranění
 * PostgreSQL režimu se ignorují; jednou na to upozorni (bez hodnot).
 */
export const warnOnLegacyDbEnv = (env: NodeJS.ProcessEnv = process.env): boolean => {
  const legacy = env.DB_CLIENT === 'postgres' || Boolean(env.DATABASE_URL);
  if (legacy && !legacyEnvWarned) {
    legacyEnvWarned = true;
    console.warn(
      'DB_CLIENT/DATABASE_URL v backend/.env se ignorují: podporovaná je jen SQLite. ' +
      'Položky můžeš z .env odstranit.',
    );
  }
  return legacy;
};

/** Připojení k SQLite databázi (singleton). */
export const getSqliteDb = async (): Promise<Database> => {
  if (sqliteDb) return sqliteDb;
  warnOnLegacyDbEnv();

  const filename = getSqlitePath();
  const fs = await import('node:fs');
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  sqliteDb = await open({ filename, driver: sqlite3.Database });

  await sqliteDb.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  return sqliteDb;
};

/** Zavře připojení k databázi. */
export const closeDbConnections = async (): Promise<void> => {
  if (sqliteDb) {
    await sqliteDb.close();
    sqliteDb = null;
  }
};

/** Cesta k SQLite souboru (SQLITE_PATH, výchozí backend/inzerty.db). */
export const getSqlitePath = (): string =>
  process.env.SQLITE_PATH ? path.resolve(process.env.SQLITE_PATH) : path.join(__dirname, '..', '..', 'inzerty.db');

/** Záloha SQLite souboru do backend/backups/. Vrací cestu, nebo null. */
export const backupSqliteDb = async (): Promise<string | null> => {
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
