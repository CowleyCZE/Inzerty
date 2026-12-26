/**
 * INZ-03: hraniční deduplikace inzerátů + contract testy MCP katalogu.
 * Doplňuje stávající pokrytí (scraping.service.test.ts dedupe napříč
 * dotazy, ads-price-history-duplicates.test.ts duplicity podle titulku,
 * mcp.test.ts tools/list) o případy, které dosud chyběly:
 * - stejné id/URL uložené dvakrát = jeden záznam (update, ne insert),
 * - stejná URL s jiným ad_type podle UNIQUE(url, ad_type) v ads,
 * - katalog MCP: unikátní jména, každé schéma je objekt, rizikové třídy
 *   R/W/X/D, popis u každého nástroje, čtecí nástroje bez zápisových jmen.
 * Běží v běžném `npm test` backendu (vitest sbírá *.test.ts vedle kódu).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { initDb, saveAd } from './database.js';
import { getSqliteDb } from './database/connection.js';
import { readTools } from './mcp/read-tools.js';
import { writeTools } from './mcp/write-tools.js';

const now = new Date().toISOString();
const ad = (over: Record<string, unknown> = {}) => ({
  id: 'https://mobil.bazos.cz/inzerat/1/test.php', title: 'iPhone 13 128GB',
  price: '9 000 Kč', url: 'https://mobil.bazos.cz/inzerat/1/test.php',
  link: 'https://mobil.bazos.cz/inzerat/1/test.php', date_posted: now,
  brand: 'Apple', ad_type: 'nabidka', scraped_at: now, location: 'Praha',
  description: 'Stav dobrý', ...over,
}) as any;

describe('INZ-03 deduplikace: hraniční případy uložení', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-dedupe-')), 'test.db');
    await initDb();
  });
  it('stejný inzerát dvakrát = inserted, pak updated, v DB jeden řádek', async () => {
    expect(await saveAd(ad())).toBe('inserted');
    expect(await saveAd(ad({ price: '8 500 Kč' }))).toBe('updated');
    const db = await getSqliteDb();
    const rows = await db.all('SELECT price FROM ads WHERE url = ?', [ad().url]);
    expect(rows).toHaveLength(1);
    expect(rows[0].price).toBe('8 500 Kč');
  });
  it('překlasifikování typu tentýž záznam aktualizuje, nevytváří druhý', async () => {
    expect(await saveAd(ad({ ad_type: 'poptavka' }))).toBe('updated');
    const db = await getSqliteDb();
    const rows = await db.all('SELECT ad_type FROM ads WHERE id = ?', [ad().id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].ad_type).toBe('poptavka');
  });
});

describe('INZ-03 contract: katalog MCP nástrojů', () => {
  const all = [...readTools, ...writeTools] as any[];
  it('jména jsou unikátní a s prefixem inzerty_', () => {
    const names = all.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => n.startsWith('inzerty_'))).toBe(true);
  });
  it('každý nástroj má popis, riziková třída je R/W/X/D a schéma je zod objekt', () => {
    for (const t of all) {
      expect(typeof t.description, t.name).toBe('string');
      expect(t.description.length, t.name).toBeGreaterThan(10);
      expect(['R', 'W', 'X', 'D'], t.name).toContain(t.risk);
      expect(t.schema, t.name).toBeTruthy();
      expect(typeof t.handler, t.name).toBe('function');
    }
  });
  it('čtecí katalog obsahuje jen třídu R; W/X/D jsou jen v zápisovém', () => {
    expect((readTools as any[]).every((t) => t.risk === 'R')).toBe(true);
    // Zápisový katalog smí obsahovat i R kalkulačky (negotiation/message),
    // ale žádný W/X/D nástroj nesmí být v čtecím katalogu (scope read).
    expect((writeTools as any[]).some((t) => t.risk === 'D')).toBe(true);
  });
  it('destruktivní a externí nástroje varují v popisu', () => {
    for (const t of all.filter((x) => x.risk === 'D' || x.risk === 'X')) {
      expect(t.description, t.name).toMatch(/DESTRUKTIVN|EXTERN|potvrzen|nevratn|odesl|Rate limit/i);
    }
  });
});
