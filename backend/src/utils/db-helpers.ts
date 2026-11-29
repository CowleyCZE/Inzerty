import { getPgPool, getSqliteDb, usingPostgres } from '../database.js';

export const queryAll = async <T>(
  sqliteQuery: string,
  sqliteParams: any[] = [],
  pgQuery?: string,
  pgParams: any[] = [],
): Promise<T[]> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    const res = await pool.query(pgQuery || sqliteQuery, pgParams);
    return res.rows as T[];
  }

  const db = await getSqliteDb();
  return db.all<T[]>(sqliteQuery, sqliteParams);
};

export const queryOne = async <T>(
  sqliteQuery: string,
  sqliteParams: any[] = [],
  pgQuery?: string,
  pgParams: any[] = [],
): Promise<T | null> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    const res = await pool.query(pgQuery || sqliteQuery, pgParams);
    const row = (res.rows as T[])[0];
    return row !== undefined ? row : null;
  }

  const db = await getSqliteDb();
  const row = await db.get<T>(sqliteQuery, sqliteParams);
  return row !== undefined ? row : null;
};

export const runQuery = async (
  sqliteQuery: string,
  sqliteParams: any[] = [],
  pgQuery?: string,
  pgParams: any[] = [],
): Promise<void> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    await pool.query(pgQuery || sqliteQuery, pgParams);
    return;
  }

  const db = await getSqliteDb();
  await db.run(sqliteQuery, sqliteParams);
};

export const parseJson = <T>(value: string | null | undefined, fallback: T): T => {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

export const clamp = (value: number, min: number, max: number): number => {
  return Math.max(min, Math.min(max, value));
};
