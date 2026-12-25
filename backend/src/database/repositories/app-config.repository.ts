/**
 * App Config Repository
 *
 * Ukládá JSON konfiguraci aplikace (alerty, export) do tabulky `app_config`,
 * aby přežila restart backendu.
 */

import { getSqliteDb } from '../connection.js';

export const getAppConfig = async <T extends Record<string, unknown>>(key: string): Promise<T | null> => {
  let raw: string | undefined;

  const db = await getSqliteDb();
raw = (await db.get<{ value: string }>('SELECT value FROM app_config WHERE key = ?', [key]))?.value;

  if (raw === undefined) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

export const saveAppConfig = async (key: string, value: Record<string, unknown>): Promise<void> => {
  const json = JSON.stringify(value);

  

  const db = await getSqliteDb();
  await db.run(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, json],
  );
};
