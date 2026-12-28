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
import { toolsForScope } from './mcp/server.js';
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
  it('stejná URL s jiným id (multi cesta) aktualizuje, nespadne na UNIQUE', async () => {
    const url = 'https://mobil.bazos.cz/inzerat/2/test.php';
    expect(await saveAd(ad({ id: url, url, link: url }))).toBe('inserted');
    // Multi-platform cesta ukládá numerické id a jiný typ i cenu.
    expect(await saveAd(ad({ id: '2', url, link: url, ad_type: 'nabidka', price: '7 000 Kč' }))).toBe('updated');
    const db = await getSqliteDb();
    const rows = await db.all('SELECT id, price FROM ads WHERE url = ?', [url]);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(url);
    expect(rows[0].price).toBe('7 000 Kč');
  });
  it('stejné numerické id z CZ a SK jsou dva inzeráty, nepřepíší se', async () => {
    const cz = 'https://mobil.bazos.cz/inzerat/3/test.php';
    const sk = 'https://mobil.bazos.sk/inzerat/3/test.php';
    expect(await saveAd(ad({ id: '3', url: cz, link: cz, source: 'bazos_cz' }))).toBe('inserted');
    expect(await saveAd(ad({ id: '3', url: sk, link: sk, source: 'bazos_sk', price: '300 €' }))).toBe('inserted');
    const db = await getSqliteDb();
    const rows = await db.all('SELECT url FROM ads WHERE url IN (?, ?) ORDER BY url', [cz, sk]);
    expect(rows.map((r: any) => r.url)).toEqual([cz, sk]);
  });
  it('chybějící volitelná pole neshodí uložení ani update', async () => {
    const url = 'https://mobil.bazos.cz/inzerat/4/test.php';
    const sparse = ad({ id: url, url, link: url, description: undefined, location: undefined, image_url: 'https://img.example/4.jpg' });
    expect(await saveAd(sparse)).toBe('inserted');
    expect(await saveAd({ ...sparse, title: undefined, price: undefined, image_url: undefined })).toBe('updated');
    const db = await getSqliteDb();
    const rows = await db.all('SELECT title, image_url FROM ads WHERE url = ?', [url]);
    expect(rows).toHaveLength(1);
    expect(rows[0].image_url).toBe('https://img.example/4.jpg');
    expect(rows[0].title).toBe('iPhone 13 128GB'); // chybějící title nesmaže uložený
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
  it('scope kontrakt: read bez W/X/D, write bez D, admin vše', () => {
    expect(toolsForScope('read').every((t) => t.risk === 'R')).toBe(true);
    expect(toolsForScope('write').some((t) => t.risk === 'D')).toBe(false);
    expect(toolsForScope('admin')).toHaveLength(all.length);
  });
  it('každé schéma je objekt zod polí s platnými názvy parametrů', () => {
    for (const t of all) {
      expect(t.schema, t.name).toBeTypeOf('object');
      expect(Array.isArray(t.schema), t.name).toBe(false);
      for (const [key, field] of Object.entries(t.schema)) {
        expect(key, t.name).toMatch(/^[a-zA-Z_][a-zA-Z0-9_]*$/);
        expect(typeof (field as any)?.safeParse, `${t.name}.${key}`).toBe('function');
      }
    }
  });
  it('katalog v docs/mcp-tools.md obsahuje každý nástroj', () => {
    const doc = fs.readFileSync(new URL('../../docs/mcp-tools.md', import.meta.url), 'utf8');
    for (const t of all) expect(doc, t.name).toContain(t.name);
  });
});
