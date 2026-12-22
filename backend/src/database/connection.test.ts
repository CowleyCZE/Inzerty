import { describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  getDbClient,
  getPgConnectionString,
  getSqlitePath,
  resolveDbClient,
  usingPostgres,
  usingSqlite,
} from './connection.js';

/**
 * Konfigurace připojení bez živé databáze. PostgreSQL je experimentální
 * režim; výchozí a podporovaná je SQLite. Integrační test proti živé
 * PostgreSQL tu záměrně není (žádné testcontainers) — viz README.
 */
describe('resolveDbClient (výběr dialektu podle env)', () => {
  it('bez DB_CLIENT je výchozí SQLite', () => {
    expect(resolveDbClient({})).toBe('sqlite');
    expect(resolveDbClient({ DB_CLIENT: '' })).toBe('sqlite');
    expect(resolveDbClient({ DB_CLIENT: 'sqlite' })).toBe('sqlite');
  });

  it('jen přesná hodnota postgres přepne na PostgreSQL', () => {
    expect(resolveDbClient({ DB_CLIENT: 'postgres' })).toBe('postgres');
    // překlepy / jiné hodnoty nesmí tiše přepnout na experimentální režim
    expect(resolveDbClient({ DB_CLIENT: 'Postgres' })).toBe('sqlite');
    expect(resolveDbClient({ DB_CLIENT: 'postgresql' })).toBe('sqlite');
    expect(resolveDbClient({ DB_CLIENT: 'pg' })).toBe('sqlite');
  });

  it('DATABASE_URL samo o sobě klienta nemění', () => {
    expect(resolveDbClient({ DATABASE_URL: 'postgres://u:p@localhost/db' })).toBe('sqlite');
  });
});

describe('getPgConnectionString', () => {
  it('vrátí DATABASE_URL, když je nastavené', () => {
    expect(getPgConnectionString({ DATABASE_URL: 'postgres://u:p@localhost:5432/inzerty' }))
      .toBe('postgres://u:p@localhost:5432/inzerty');
  });

  it('bez DATABASE_URL poctivě selže s návodem', () => {
    expect(() => getPgConnectionString({})).toThrow(/DATABASE_URL/);
    expect(() => getPgConnectionString({ DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });
});

describe('aktuální proces (testovací běh = SQLite)', () => {
  it('usingPostgres/usingSqlite/getDbClient jsou konzistentní', () => {
    // Testy běží bez DB_CLIENT=postgres; kdyby někdo pustil testy proti
    // PostgreSQL, tenhle test to odhalí místo tichého přeskočení.
    expect(getDbClient()).toBe(resolveDbClient());
    expect(usingPostgres()).toBe(getDbClient() === 'postgres');
    expect(usingSqlite()).toBe(getDbClient() === 'sqlite');
    expect(usingPostgres()).not.toBe(usingSqlite());
  });

  it('getSqlitePath respektuje SQLITE_PATH a jinak míří na backend/inzerty.db', () => {
    const prev = process.env.SQLITE_PATH;
    try {
      process.env.SQLITE_PATH = '/tmp/inzerty-test.db';
      expect(getSqlitePath()).toBe('/tmp/inzerty-test.db');
      delete process.env.SQLITE_PATH;
      expect(getSqlitePath().endsWith(path.join('backend', 'inzerty.db'))).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.SQLITE_PATH;
      else process.env.SQLITE_PATH = prev;
    }
  });
});
