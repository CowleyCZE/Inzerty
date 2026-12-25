/**
 * Dávka 1: historie cen inzerátů (ad_price_history) a detekce
 * duplicitních inzerátů — repository, service, REST i MCP nástroje.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from './app.js';
import { initDb, clearDatabase } from './database/init.js';
import { closeDbConnections } from './database/connection.js';
import {
  saveAd, getAdPriceHistoryRows, getLatestOfferPriceDrops,
  getDuplicateAdGroups, normalizeDuplicateTitle, type AdInput,
} from './database/repositories/ads.repository.js';
import { saveMatch } from './database/repositories/matches.repository.js';
import { getAdPriceHistory, listDuplicateAds, listMatches, getMatch, listAds } from './services/catalog.service.js';
import { readTools } from './mcp/read-tools.js';

const ad = (over: Partial<AdInput>): AdInput => ({
  id: 'a1',
  title: 'iPhone 13 Pro 128GB',
  price: '10 000 Kč',
  url: 'https://example.cz/a1',
  date_posted: '2026-12-20',
  brand: 'Apple',
  ad_type: 'nabidka',
  scraped_at: '2026-12-20T10:00:00.000Z',
  location: 'Praha',
  description: 'Super stav',
  ...over,
});

describe('Historie cen a duplicity inzerátů', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-price-history-')), 'test.db',
    );
    await initDb();
  }, 60000);

  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await closeDbConnections();
  });

  it('uložení nového inzerátu zapíše první záznam historie', async () => {
    await saveAd(ad({}));
    const { rows, total } = await getAdPriceHistoryRows('a1');
    expect(total).toBe(1);
    expect(rows[0]?.price_value).toBe(10000);
    expect(rows[0]?.previous_price_value).toBeNull();
    expect(rows[0]?.url).toBe('https://example.cz/a1');
    expect(rows[0]?.recorded_at).toBe('2026-12-20T10:00:00.000Z');
  });

  it('změna ceny zapíše záznam s předchozí cenou, stejná cena nezapisuje', async () => {
    await saveAd(ad({}));
    await saveAd(ad({ scraped_at: '2026-12-21T10:00:00.000Z' })); // stejná cena
    await saveAd(ad({ price: '9 000 Kč', scraped_at: '2026-12-22T10:00:00.000Z' }));
    await saveAd(ad({ price: '9 500 Kč', scraped_at: '2026-12-23T10:00:00.000Z' }));
    const { rows, total } = await getAdPriceHistoryRows('a1');
    expect(total).toBe(3);
    // od nejnovějšího
    expect(rows.map((r) => [r.previous_price_value, r.price_value])).toEqual([
      [9000, 9500],
      [10000, 9000],
      [null, 10000],
    ]);
  });

  it('přechod na placeholder cenu a zpět se také zaznamená', async () => {
    await saveAd(ad({}));
    await saveAd(ad({ price: '1 Kč', scraped_at: '2026-12-21T10:00:00.000Z' }));
    await saveAd(ad({ price: '8 000 Kč', scraped_at: '2026-12-22T10:00:00.000Z' }));
    const { rows, total } = await getAdPriceHistoryRows('a1');
    expect(total).toBe(3);
    expect(rows[1]?.price_value).toBeNull();
    expect(rows[1]?.previous_price_value).toBe(10000);
    expect(rows[0]?.previous_price_value).toBeNull();
    expect(rows[0]?.price_value).toBe(8000);
  });

  it('historie přes service podle id i URL, limit a nenalezený inzerát', async () => {
    await saveAd(ad({}));
    await saveAd(ad({ price: '9 000 Kč', scraped_at: '2026-12-22T10:00:00.000Z' }));
    const byId = await getAdPriceHistory({ id: 'a1' });
    expect(byId?.ad.id).toBe('a1');
    expect(byId?.total).toBe(2);
    expect(byId?.history[0]).toMatchObject({ priceValue: 9000, previousPriceValue: 10000 });
    const byUrl = await getAdPriceHistory({ url: 'https://example.cz/a1', limit: 1 });
    expect(byUrl?.history.length).toBe(1);
    expect(byUrl?.total).toBe(2);
    expect(await getAdPriceHistory({ id: 'neexistuje' })).toBeNull();
  });

  it('REST GET /ads/price-history: id, url, validace a 404', async () => {
    await saveAd(ad({}));
    await saveAd(ad({ price: '9 000 Kč', scraped_at: '2026-12-22T10:00:00.000Z' }));

    const byId = await request(app).get('/ads/price-history').query({ id: 'a1' });
    expect(byId.status).toBe(200);
    expect(byId.body.success).toBe(true);
    expect(byId.body.total).toBe(2);
    expect(byId.body.history[0].priceValue).toBe(9000);

    const byUrl = await request(app).get('/ads/price-history')
      .query({ url: 'https://example.cz/a1', limit: 9999 });
    expect(byUrl.status).toBe(200);
    expect(byUrl.body.limit).toBe(200); // strop

    expect((await request(app).get('/ads/price-history')).status).toBe(400);
    expect((await request(app).get('/ads/price-history')
      .query({ id: 'a1', url: 'https://example.cz/a1' })).status).toBe(400);
    expect((await request(app).get('/ads/price-history')
      .query({ id: 'a1', limit: 'abc' })).status).toBe(400);
    expect((await request(app).get('/ads/price-history')
      .query({ id: 'neexistuje' })).status).toBe(404);
  });

  it('seznam shod nese offerPriceDrop jen při posledním poklesu ceny nabídky', async () => {
    await saveAd(ad({}));
    await saveAd(ad({
      id: 'd1', title: 'Koupím iPhone 13 Pro', price: '15 000 Kč',
      url: 'https://example.cz/d1', ad_type: 'poptavka',
    }));
    await saveMatch('a1', 'd1', 90, false);

    let { matches } = await listMatches({ limit: 50, offset: 0 });
    expect(matches[0].offerPriceDrop).toBeNull();

    await saveAd(ad({ price: '9 000 Kč', scraped_at: '2026-12-22T10:00:00.000Z' }));
    ({ matches } = await listMatches({ limit: 50, offset: 0 }));
    expect(matches[0].offerPriceDrop).toEqual({
      from: 10000, to: 9000, at: '2026-12-22T10:00:00.000Z',
    });
    const detail = await getMatch(matches[0].matchKey);
    expect(detail.offerPriceDrop).toEqual(matches[0].offerPriceDrop);

    // cena zase vzroste -> příznak zmizí
    await saveAd(ad({ price: '9 500 Kč', scraped_at: '2026-12-23T10:00:00.000Z' }));
    ({ matches } = await listMatches({ limit: 50, offset: 0 }));
    expect(matches[0].offerPriceDrop).toBeNull();

    expect(await getLatestOfferPriceDrops([])).toEqual({});
    expect(await getLatestOfferPriceDrops(['neexistuje'])).toEqual({});
  });

  it('normalizace titulku pro duplicity', () => {
    expect(normalizeDuplicateTitle('  iPhone 13 Pro! 128GB ')).toBe('iphone 13 pro 128gb');
    expect(normalizeDuplicateTitle('Škoda Octavia – super stav')).toBe('skoda octavia super stav');
  });

  it('duplicity: stejný normalizovaný titulek a cena, různé URL', async () => {
    await saveAd(ad({}));
    await saveAd(ad({ id: 'a2', title: 'IPHONE 13 pro 128gb!', url: 'https://example.cz/a2' }));
    await saveAd(ad({ id: 'a3', title: 'iPhone 13 Pro 128GB', url: 'https://example.cz/a3', price: '11 000 Kč' }));
    await saveAd(ad({ id: 'a4', title: 'iPhone 12', url: 'https://example.cz/a4' }));
    // stejná URL jako a1, jiný typ -> sama o sobě duplicitu netvoří
    await saveAd(ad({ id: 'a5', title: 'Samsung Galaxy S23', url: 'https://example.cz/a5' }));
    await saveAd(ad({ id: 'a6', title: 'Samsung Galaxy S23', url: 'https://example.cz/a5', ad_type: 'poptavka' }));

    const { groups, total } = await getDuplicateAdGroups({});
    expect(total).toBe(1);
    expect(groups[0]?.count).toBe(2);
    expect(groups[0]?.distinctUrlCount).toBe(2);
    expect(groups[0]?.priceValue).toBe(10000);
    expect(groups[0]?.ads.map((a) => a.url).sort())
      .toEqual(['https://example.cz/a1', 'https://example.cz/a2']);
  });

  it('duplicity: filtr jen nabídky a stránkování se stropem', async () => {
    for (let i = 0; i < 3; i += 1) {
      await saveAd(ad({ id: `n${i}`, title: `Telefon X${i}`, url: `https://example.cz/n${i}` }));
      await saveAd(ad({ id: `n${i}b`, title: `telefon x${i}`, url: `https://example.cz/n${i}b` }));
    }
    await saveAd(ad({ id: 'p1', title: 'Koupím telefon', url: 'https://example.cz/p1', ad_type: 'poptavka' }));
    await saveAd(ad({ id: 'p2', title: 'Koupím telefon', url: 'https://example.cz/p2', ad_type: 'poptavka' }));

    const offers = await listDuplicateAds({ adType: 'nabidka', limit: 2, offset: 0 });
    expect(offers.total).toBe(3);
    expect(offers.groups.length).toBe(2);
    const rest = await listDuplicateAds({ adType: 'nabidka', limit: 2, offset: 2 });
    expect(rest.groups.length).toBe(1);
    const capped = await listDuplicateAds({ limit: 9999 });
    expect(capped.limit).toBe(200);
    expect(capped.total).toBe(4);
  });

  it('REST GET /ads/duplicates: odpověď a validace adType', async () => {
    await saveAd(ad({}));
    await saveAd(ad({ id: 'a2', url: 'https://example.cz/a2' }));
    const res = await request(app).get('/ads/duplicates').query({ adType: 'nabidka' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.total).toBe(1);
    expect(res.body.groups[0].count).toBe(2);
    expect((await request(app).get('/ads/duplicates').query({ adType: 'vse' })).status).toBe(400);
  });

  it('MCP nástroje existují, jsou třídy R a varují na nedůvěryhodná data', async () => {
    await saveAd(ad({}));
    await saveAd(ad({ id: 'a2', url: 'https://example.cz/a2', price: '9 000 Kč' }));
    await saveAd(ad({ price: '9 000 Kč', scraped_at: '2026-12-22T10:00:00.000Z' }));

    const history = readTools.find((t) => t.name === 'inzerty_ads_price_history');
    const duplicates = readTools.find((t) => t.name === 'inzerty_ads_duplicates');
    expect(history?.risk).toBe('R');
    expect(duplicates?.risk).toBe('R');
    expect(history?.description).toContain('nedůvěryhodná data');
    expect(duplicates?.description).toContain('nedůvěryhodná data');

    const result: any = await history!.handler({ url: 'https://example.cz/a1' }, { scope: 'read' });
    expect(result.total).toBe(2);
    expect(result.history[0].priceValue).toBe(9000);
    await expect(history!.handler({}, { scope: 'read' })).rejects.toThrow(/id nebo url/);
    await expect(history!.handler({ id: 'a1', url: 'https://example.cz/a1' }, { scope: 'read' }))
      .rejects.toThrow(/ne obojí/);
    await expect(history!.handler({ id: 'neexistuje' }, { scope: 'read' }))
      .rejects.toThrow(/nenalezeno/);

    const dup: any = await duplicates!.handler({ adType: 'nabidka' }, { scope: 'read' });
    expect(dup.total).toBe(1);
    expect(dup.groups[0].count).toBe(2);
  });

  it('hledání v popisu a getMatch přes id klíč (SQLite placeholdery)', async () => {
    await saveAd(ad({ description: 'Baterie 91 procent, unikátní popis xyz' }));
    await saveAd(ad({
      id: 'd1', title: 'Koupím iPhone 13 Pro', price: '12 000 Kč',
      url: 'https://example.cz/d1', ad_type: 'poptavka', description: 'Sháním',
    }));
    const found = await listAds({ search: 'unikátní popis xyz', limit: 10, offset: 0 });
    expect(found.total).toBe(1);
    expect(found.ads[0]?.id).toBe('a1');

    await saveMatch('a1', 'd1', 95, false);
    const byIdKey = await getMatch('a1__d1');
    expect(byIdKey?.offer?.id).toBe('a1');
    const searched = await listMatches({ search: 'Koupím iPhone', limit: 10, offset: 0 });
    expect(searched.total).toBe(1);
  });
});
