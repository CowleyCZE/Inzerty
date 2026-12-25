import { getSqliteDb } from '../database.js';

/** SQLite dotaz vracející všechny řádky (placeholdery `?`). */
export const queryAll = async <T>(query: string, params: any[] = []): Promise<T[]> => {
  const db = await getSqliteDb();
  return db.all<T[]>(query, params);
};

/** SQLite dotaz vracející první řádek, nebo null. */
export const queryOne = async <T>(query: string, params: any[] = []): Promise<T | null> => {
  const db = await getSqliteDb();
  const row = await db.get<T>(query, params);
  return row !== undefined ? row : null;
};

/** SQLite příkaz bez výsledku. */
export const runQuery = async (query: string, params: any[] = []): Promise<void> => {
  const db = await getSqliteDb();
  await db.run(query, params);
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
