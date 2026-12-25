import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { getSqlitePath, warnOnLegacyDbEnv } from './connection.js';

/**
 * Konfigurace připojení bez živé databáze. Podporovaná je jen SQLite
 * (PostgreSQL režim odstraněn v auditu 2026-12-25, bod 9).
 */
describe('SQLite připojení', () => {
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

  it('zbytkové DB_CLIENT/DATABASE_URL se poznají jako legacy (bez hodnot ve varování)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(warnOnLegacyDbEnv({})).toBe(false);
      expect(warnOnLegacyDbEnv({ DB_CLIENT: 'sqlite' })).toBe(false);
      expect(warnOnLegacyDbEnv({ DB_CLIENT: 'postgres' })).toBe(true);
      expect(warnOnLegacyDbEnv({ DATABASE_URL: 'postgres://u:p@localhost/db' })).toBe(true);
      const printed = warn.mock.calls.flat().join(' ');
      expect(printed).not.toContain('postgres://');
    } finally {
      warn.mockRestore();
    }
  });
});
