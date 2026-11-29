import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { initDb, clearDatabase } from './init.js';
import { getSqliteDb, closeDbConnections, usingPostgres } from './connection.js';
import { saveAd } from './repositories/ads.repository.js';
import type { AdInput } from './repositories/ads.repository.js';

const mockAd: AdInput = {
  id: 'clear-test-ad',
  title: 'Inzerát pro test mazání',
  price: '5 000 Kč',
  url: 'https://example.com/clear-test-ad',
  date_posted: '2026-01-01',
  brand: 'bmw',
  ad_type: 'nabidka',
  scraped_at: new Date().toISOString(),
};

describe('clearDatabase (Bod 19)', () => {
  beforeAll(async () => {
    await initDb();
  });

  afterAll(async () => {
    await closeDbConnections();
  });

  it('smaže data, ale zachová nastavení, šablony a váhy', async () => {
    if (usingPostgres()) {
      console.warn('Test přeskočen: vyžaduje SQLite (PostgreSQL se maže ručně dle NÁVODu)');
      return;
    }

    const db = await getSqliteDb();

    await saveAd(mockAd);

    await db.exec(`UPDATE alert_settings SET telegram_bot_token = 'tajny-token' WHERE id = 1`);
    await db.exec(`INSERT OR IGNORE INTO email_templates (name, subject, body) VALUES ('clear-test-šablona', 'Předmět', 'Text')`);
    await db.exec(`INSERT OR IGNORE INTO message_templates (name, channel, side, body) VALUES ('clear-test-zpráva', 'email', 'buyer', 'Text')`);

    await clearDatabase();

    const adsCount = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM ads');
    const matchesCount = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM matches');
    const conversationsCount = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM conversations');
    const dealStatesCount = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM deal_states');
    const calendarCount = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM calendar_events');
    const logsCount = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM email_notifications_log');
    const fraudHistoryCount = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM fraud_analysis_history');

    expect(adsCount?.c).toBe(0);
    expect(matchesCount?.c).toBe(0);
    expect(conversationsCount?.c).toBe(0);
    expect(dealStatesCount?.c).toBe(0);
    expect(calendarCount?.c).toBe(0);
    expect(logsCount?.c).toBe(0);
    expect(fraudHistoryCount?.c).toBe(0);

    const alertSetting = await db.get<{ telegram_bot_token: string | null }>(
      'SELECT telegram_bot_token FROM alert_settings WHERE id = 1'
    );
    expect(alertSetting?.telegram_bot_token).toBe('tajny-token');

    const templates = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM email_templates');
    const messageTemplates = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM message_templates');
    const weights = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM priority_weights');
    const priority = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM priority_settings');
    const exportSettings = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM export_settings');

    expect(templates?.c).toBeGreaterThan(0);
    expect(messageTemplates?.c).toBeGreaterThan(0);
    expect(weights?.c).toBeGreaterThan(0);
    expect(priority?.c).toBeGreaterThan(0);
    expect(exportSettings?.c).toBeGreaterThan(0);

    const fk = await db.get<{ foreign_keys: number }>('PRAGMA foreign_keys');
    expect(fk?.foreign_keys).toBe(1);
  });

  it('umí bezpečně proběhnout opakovaně (idempotence)', async () => {
    if (usingPostgres()) {
      return;
    }
    await clearDatabase();
    await clearDatabase();

    const adsCount = await getSqliteDb().then((db) => db.get<{ c: number }>('SELECT COUNT(*) AS c FROM ads'));
    expect(adsCount?.c).toBe(0);
  });
});
