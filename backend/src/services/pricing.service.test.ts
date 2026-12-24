/**
 * Dávka 2: tržní cena + kalkulačka čistého zisku (služba, REST, MCP).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from '../app.js';
import { initDb, saveAd } from '../database.js';
import { closeDbConnections } from '../database/connection.js';
import { readTools } from '../mcp/read-tools.js';
import { calculateProfit, deriveModelKey, getMarketPrice, quantile } from './pricing.service.js';

const KEY = 'pricing-key';
const auth = (r: request.Test) => r.set('x-api-key', KEY);
const now = new Date().toISOString();
let seq = 0;
const ad = (title: string, price: string, brand = 'Apple', adType = 'nabidka') => {
  seq += 1;
  return saveAd({
    id: `p${seq}`, title, price, url: `https://example.cz/p${seq}`,
    date_posted: now, brand, ad_type: adType, scraped_at: now,
    location: 'Praha', description: 'Popis',
  });
};

describe('deriveModelKey / quantile', () => {
  it('varianta je součástí klíče, úložiště ne', () => {
    expect(deriveModelKey('iPhone 13 Pro 128GB')).toBe('iphone 13 pro');
    expect(deriveModelKey('Prodám iPhone 13')).toBe('iphone 13');
    expect(deriveModelKey('iPhone 16e')).toBe('iphone 16e');
    expect(deriveModelKey('Samsung Galaxy S23 Ultra 512GB')).toBe('galaxy s23 ultra');
    expect(deriveModelKey('Samsung S23')).toBe('galaxy s23');
    expect(deriveModelKey('Google Pixel 8 Pro')).toBe('pixel 8 pro');
    expect(deriveModelKey('Xiaomi Redmi Note 13 Pro 256GB')).toBe(deriveModelKey('Redmi Note 13 Pro'));
    expect(deriveModelKey('telefon')).toBe('');
  });

  it('kvantil lineárně interpoluje', () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile([10], 0.25)).toBe(10);
    expect(quantile([0, 10], 0.25)).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
  });
});

describe('calculateProfit', () => {
  it('výchozí odhady jsou v assumptions, marže z prodejní ceny', () => {
    const r = calculateProfit({ buyPrice: 8000, sellPrice: 10000 });
    expect(r.grossProfit).toBe(2000);
    expect(r.costs).toEqual({ shippingToMe: 99, shippingToBuyer: 99, codFee: 49, otherCosts: 0, total: 247 });
    expect(r.netProfit).toBe(1753);
    expect(r.marginPercent).toBe(17.53);
    expect(r.assumptions.map((a) => a.field)).toEqual(['shippingToMe', 'shippingToBuyer', 'codFee']);
    expect(r.assumptions[0]?.note).toContain('odhad');
  });

  it('zadané náklady (i nuly) se nedosazují a ztráta se neořezává', () => {
    const r = calculateProfit({
      buyPrice: 10000, sellPrice: 9000,
      shippingToMe: 0, shippingToBuyer: 150, codFee: 0, otherCosts: 100,
    });
    expect(r.netProfit).toBe(-1250);
    expect(r.marginPercent).toBe(-13.89);
    expect(r.assumptions).toEqual([]);
  });

  it('sellPrice=0 → marže null; záporné/chybějící vstupy jsou chyba', () => {
    expect(calculateProfit({ buyPrice: 0, sellPrice: 0 }).marginPercent).toBeNull();
    expect(() => calculateProfit({ buyPrice: -1, sellPrice: 100 })).toThrow(/buyPrice/);
    expect(() => calculateProfit({ buyPrice: 100, sellPrice: Number.NaN })).toThrow(/sellPrice/);
    expect(() => calculateProfit({ buyPrice: 100, sellPrice: 200, codFee: -5 })).toThrow(/codFee/);
  });
});

describe('getMarketPrice + REST + MCP', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-pricing-')), 'test.db');
    process.env.API_KEY = KEY;
    await initDb();
    for (const price of [8000, 9000, 10000, 11000, 12000]) {
      await ad('iPhone 13 Pro 128GB', String(price));
    }
    await ad('iPhone 13 128GB', '6000'); // jiná varianta
    await ad('iPhone 14', '15000'); // jiná generace
    await ad('Kryt pro iPhone 13 Pro', '500'); // příslušenství
    await ad('Koupím iPhone 13 Pro', '3000'); // poptávka v obsahu
    await ad('iPhone 13 Pro', '1'); // placeholder cena → price_value null
    await ad('iPhone 13 Pro', '20000', 'Apple', 'poptavka'); // poptávka
    await ad('Samsung Galaxy S23 Ultra', '18000', 'Samsung');
    await ad('Samsung Galaxy S23 Ultra 512GB', '20000', 'Samsung');
  }, 60000);

  afterAll(async () => {
    delete process.env.API_KEY;
    await closeDbConnections();
  });

  it('model filtruje přes klíč z titulku, statistiky sedí', async () => {
    const r = await getMarketPrice({ brand: 'apple', model: 'iPhone 13 Pro' });
    expect(r).toMatchObject({
      modelKey: 'iphone 13 pro', count: 5, lowSample: false,
      min: 8000, q1: 9000, median: 10000, q3: 11000, max: 12000, comparison: null,
    });
  });

  it('bez modelu celá značka; price klasifikuje pod/průměr/nad', async () => {
    const brand = await getMarketPrice({ brand: 'Apple' });
    expect(brand).toMatchObject({ count: 7, median: 10000, q1: 8500, q3: 11500 });
    expect((await getMarketPrice({ brand: 'Apple', price: 8000 })).comparison)
      .toEqual({ price: 8000, deviationPercent: -20, classification: 'pod' });
    expect((await getMarketPrice({ brand: 'Apple', price: 10500 })).comparison?.classification).toBe('průměr');
    expect((await getMarketPrice({ brand: 'Apple', price: 12000 })).comparison?.classification).toBe('nad');
  });

  it('malý vzorek a prázdný vzorek se hlásí poctivě', async () => {
    const small = await getMarketPrice({ brand: 'Samsung', model: 'Galaxy S23 Ultra' });
    expect(small).toMatchObject({ count: 2, lowSample: true, median: 19000, q1: 18500, q3: 19500 });
    const empty = await getMarketPrice({ brand: 'Nokia', price: 1000 });
    expect(empty).toMatchObject({
      count: 0, lowSample: true, min: null, q1: null, median: null, q3: null, max: null, comparison: null,
    });
  });

  it('validace: chybějící značka, neodvoditelný model, záporná cena', async () => {
    await expect(getMarketPrice({ brand: ' ' })).rejects.toThrow(/brand/);
    await expect(getMarketPrice({ brand: 'Apple', model: 'telefon' })).rejects.toThrow(/model/);
    await expect(getMarketPrice({ brand: 'Apple', price: -1 })).rejects.toThrow(/price/);
  });

  it('REST GET /pricing/market-price a /pricing/profit-calculate', async () => {
    const market = await auth(request(app).get('/pricing/market-price?brand=Apple&model=iPhone%2013%20Pro&price=8000'));
    expect(market.status).toBe(200);
    expect(market.body).toMatchObject({ success: true, count: 5, median: 10000 });
    expect(market.body.comparison.classification).toBe('pod');

    const profit = await auth(request(app).get('/pricing/profit-calculate?buyPrice=8000&sellPrice=10000&codFee=0'));
    expect(profit.status).toBe(200);
    expect(profit.body.netProfit).toBe(1802);
    expect(profit.body.assumptions.map((a: any) => a.field)).toEqual(['shippingToMe', 'shippingToBuyer']);

    expect((await auth(request(app).get('/pricing/market-price'))).status).toBe(400);
    expect((await auth(request(app).get('/pricing/market-price?brand=Apple&price=abc'))).status).toBe(400);
    expect((await auth(request(app).get('/pricing/profit-calculate?buyPrice=8000'))).status).toBe(400);
    expect((await auth(request(app).get('/pricing/profit-calculate?buyPrice=-1&sellPrice=100'))).status).toBe(400);
  });

  it('MCP nástroje třídy R vrací totéž co služba', async () => {
    const market = readTools.find((t) => t.name === 'inzerty_market_price');
    const profit = readTools.find((t) => t.name === 'inzerty_profit_calculate');
    expect(market?.risk).toBe('R');
    expect(profit?.risk).toBe('R');
    const m = await market!.handler({ brand: 'Samsung', model: 'Galaxy S23 Ultra' }, { scope: 'read' }) as any;
    expect(m).toMatchObject({ count: 2, lowSample: true, median: 19000 });
    const p = await profit!.handler({ buyPrice: 8000, sellPrice: 10000 }, { scope: 'read' }) as any;
    expect(p.netProfit).toBe(1753);
    expect(p.assumptions).toHaveLength(3);
  });
});
