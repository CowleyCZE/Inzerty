/**
 * App Config Repository
 *
 * Ukládá JSON konfiguraci aplikace (alerty, export) do tabulky `app_config`,
 * aby přežila restart backendu.
 */

import { getSqliteDb, getPgPool, usingPostgres } from '../connection.js';

export const getAppConfig = async <T extends Record<string, unknown>>(key: string): Promise<T | null> => {
  let raw: string | undefined;

  if (usingPostgres()) {
    const res = await getPgPool().query('SELECT value FROM app_config WHERE key = $1', [key]);
    raw = (res.rows as { value: string }[])[0]?.value;
  } else {
    const db = await getSqliteDb();
    raw = (await db.get<{ value: string }>('SELECT value FROM app_config WHERE key = ?', [key]))?.value;
  }

  if (raw === undefined) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

export const saveAppConfig = async (key: string, value: Record<string, unknown>): Promise<void> => {
  const json = JSON.stringify(value);

  if (usingPostgres()) {
    await getPgPool().query(
      `INSERT INTO app_config (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, json],
    );
    return;
  }

  const db = await getSqliteDb();
  await db.run(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, json],
  );
};
