/**
 * Ads Repository
 * 
 * Database operations for the 'ads' table
 */

import { getSqliteDb, getPgPool, usingPostgres } from '../connection.js';
import type { AdPriceHistoryRow, AdRow } from '../types.js';
import { normalizeAdText, normalizeLocation } from '../../utils/ad-classification.js';
import { priceValueCzk } from '../../utils/currency.js';

export interface AdInput {
  id: string;
  title: string;
  price: string;
  link?: string | undefined;
  url?: string | undefined;
  date_posted: string;
  brand: string;
  ad_type: string;
  scraped_at: string;
  description?: string | undefined;
  location?: string | undefined;
  image_url?: string | undefined;
  source?: string | undefined;
  external_id?: string | undefined;
  posted_at?: string | undefined;
  seller?: Record<string, any> | undefined;
  metadata?: Record<string, any> | undefined;
}

export type SaveAdOutcome = 'inserted' | 'updated';

/**
 * Save an ad to the database. Opakované uložení stejného inzerátu záznam
 * aktualizuje (včetně překlasifikování typu a doplnění obrázku), místo aby
 * ho tiše ignorovalo — první (často špatná) klasifikace tak nezůstává navždy.
 * Placeholder ceny (1 Kč, 111 111 Kč) se ukládají s price_value = null,
 * text ceny zůstává zachovaný.
 */
export const saveAd = async (ad: AdInput): Promise<SaveAdOutcome> => {
  // price_value je vždy v Kč: ceny z Bazoš SK (EUR) se přepočítají kurzem.
  const safePriceValue = priceValueCzk(ad.price, ad.source);

  const source = ad.source || 'bazos_cz';
  const externalId = ad.external_id || ad.id;
  const location = ad.location ? normalizeLocation(ad.location) : null;

  // Zvýšená opatrnost pro PostgreSQL TIMESTAMPTZ
  // Pokud posted_at není platné datum, použijeme scraped_at jako fallback pro Postgres
  let postedAt: string;
  const adPostedAt = (ad as any).posted_at;

  if (adPostedAt && !isNaN(Date.parse(adPostedAt))) {
    postedAt = new Date(adPostedAt).toISOString();
  } else if (ad.date_posted && !isNaN(Date.parse(ad.date_posted))) {
    postedAt = new Date(ad.date_posted).toISOString();
  } else {
    postedAt = ad.scraped_at || new Date().toISOString();
  }

  // Zajistit že i scraped_at je validní
  const scrapedAt = ad.scraped_at && !isNaN(Date.parse(ad.scraped_at))
    ? new Date(ad.scraped_at).toISOString()
    : new Date().toISOString();

  const sellerInfo = ad.seller ? JSON.stringify(ad.seller) : null;
  const metadata = ad.metadata ? JSON.stringify(ad.metadata) : null;
  const params = [
    ad.id,
    ad.title,
    ad.price,
    safePriceValue,
    location,
    ad.description || null,
    ad.date_posted,
    ad.link || ad.url,
    ad.image_url || '',
    ad.ad_type,
    ad.brand,
    scrapedAt,
    '',
    null,
    source,
    externalId,
    postedAt,
    sellerInfo,
    metadata,
  ];

  if (usingPostgres()) {
    const pool = getPgPool();
    const existing = await pool.query('SELECT id, price_value FROM ads WHERE id = $1', [ad.id]);
    await pool.query(
      `INSERT INTO ads (id, title, price, price_value, location, description, date_posted, url, image_url, ad_type, brand, scraped_at, model_ai, embedding, source, external_id, posted_at, seller_info, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         price = EXCLUDED.price,
         price_value = EXCLUDED.price_value,
         location = EXCLUDED.location,
         description = EXCLUDED.description,
         date_posted = EXCLUDED.date_posted,
         url = EXCLUDED.url,
         image_url = CASE WHEN EXCLUDED.image_url <> '' THEN EXCLUDED.image_url ELSE ads.image_url END,
         ad_type = EXCLUDED.ad_type,
         brand = EXCLUDED.brand,
         scraped_at = EXCLUDED.scraped_at,
         source = EXCLUDED.source,
         external_id = EXCLUDED.external_id,
         posted_at = EXCLUDED.posted_at,
         seller_info = COALESCE(EXCLUDED.seller_info, ads.seller_info),
         metadata = COALESCE(EXCLUDED.metadata, ads.metadata)`,
      params,
    );
    const previousPriceValue = existing.rows.length > 0 ? (existing.rows[0].price_value ?? null) : null;
    if (existing.rows.length === 0 || priceValueChanged(previousPriceValue, safePriceValue)) {
      await recordPriceHistory({
        adId: ad.id, url: ad.link || ad.url || null, price: ad.price,
        priceValue: safePriceValue, previousPriceValue, recordedAt: scrapedAt,
      });
    }
    return existing.rows.length > 0 ? 'updated' : 'inserted';
  }

  const db = await getSqliteDb();
  const existing = await db.get<{ id: string; price_value: number | null }>('SELECT id, price_value FROM ads WHERE id = ?', [ad.id]);
  await db.run(
    `INSERT INTO ads (id, title, price, price_value, location, description, date_posted, url, image_url, ad_type, brand, scraped_at, model_ai, embedding, source, external_id, posted_at, seller_info, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       price = excluded.price,
       price_value = excluded.price_value,
       location = excluded.location,
       description = excluded.description,
       date_posted = excluded.date_posted,
       url = excluded.url,
       image_url = CASE WHEN excluded.image_url <> '' THEN excluded.image_url ELSE ads.image_url END,
       ad_type = excluded.ad_type,
       brand = excluded.brand,
       scraped_at = excluded.scraped_at,
       source = excluded.source,
       external_id = excluded.external_id,
       posted_at = excluded.posted_at,
       seller_info = COALESCE(excluded.seller_info, ads.seller_info),
       metadata = COALESCE(excluded.metadata, ads.metadata)`,
    params,
  );
  const previousPriceValue = existing ? (existing.price_value ?? null) : null;
  if (!existing || priceValueChanged(previousPriceValue, safePriceValue)) {
    await recordPriceHistory({
      adId: ad.id, url: ad.link || ad.url || null, price: ad.price,
      priceValue: safePriceValue, previousPriceValue, recordedAt: scrapedAt,
    });
  }
  return existing ? 'updated' : 'inserted';
};

/** Změnila se číselná cena (včetně přechodu na/z placeholderu null)? */
const priceValueChanged = (previous: number | null, next: number | null): boolean =>
  (previous === null) !== (next === null)
  || (previous !== null && next !== null && Number(previous) !== next);

interface PriceHistoryEntry {
  adId: string;
  url: string | null;
  price: string | null;
  priceValue: number | null;
  previousPriceValue: number | null;
  recordedAt: string;
}

/**
 * Zapíše záznam do historie cen. Best-effort: selhání (např. chybějící
 * tabulka v DB vytvořené starší verzí bez proběhlé inicializace) nesmí
 * shodit uložení inzerátu při scrapování — jen se zaloguje.
 */
const recordPriceHistory = async (entry: PriceHistoryEntry): Promise<void> => {
  try {
    if (usingPostgres()) {
      const pool = getPgPool();
      await pool.query(
        'INSERT INTO ad_price_history (ad_id, url, price, price_value, previous_price_value, recorded_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [entry.adId, entry.url, entry.price, entry.priceValue, entry.previousPriceValue, entry.recordedAt],
      );
      return;
    }
    const db = await getSqliteDb();
    await db.run(
      'INSERT INTO ad_price_history (ad_id, url, price, price_value, previous_price_value, recorded_at) VALUES (?, ?, ?, ?, ?, ?)',
      [entry.adId, entry.url, entry.price, entry.priceValue, entry.previousPriceValue, entry.recordedAt],
    );
  } catch (error: any) {
    console.error('Historie cen: záznam se nepodařilo uložit:', error?.message?.substring(0, 200));
  }
};

/** Strop počtu záznamů historie cen v jedné odpovědi. */
export const PRICE_HISTORY_MAX_LIMIT = 200;

/**
 * Historie cen jednoho inzerátu od nejnovějšího záznamu.
 * Vrací stránku záznamů a celkový počet.
 */
export const getAdPriceHistoryRows = async (
  adId: string,
  limit = 50,
  offset = 0,
): Promise<{ rows: AdPriceHistoryRow[]; total: number }> => {
  const safeLimit = Math.min(Math.max(Math.floor(limit) || 50, 1), PRICE_HISTORY_MAX_LIMIT);
  const safeOffset = Math.max(Math.floor(offset) || 0, 0);
  if (usingPostgres()) {
    const pool = getPgPool();
    const totalRes = await pool.query('SELECT COUNT(*) AS c FROM ad_price_history WHERE ad_id = $1', [adId]);
    const res = await pool.query(
      'SELECT * FROM ad_price_history WHERE ad_id = $1 ORDER BY recorded_at DESC, id DESC LIMIT $2 OFFSET $3',
      [adId, safeLimit, safeOffset],
    );
    return { rows: res.rows as AdPriceHistoryRow[], total: parseInt(totalRes.rows[0]?.c || '0', 10) };
  }
  const db = await getSqliteDb();
  const totalRow = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM ad_price_history WHERE ad_id = ?', [adId]);
  const rows = await db.all<AdPriceHistoryRow[]>(
    'SELECT * FROM ad_price_history WHERE ad_id = ? ORDER BY recorded_at DESC, id DESC LIMIT ? OFFSET ?',
    [adId, safeLimit, safeOffset],
  );
  return { rows, total: totalRow?.c || 0 };
};

export interface OfferPriceDrop {
  from: number;
  to: number;
  at: string;
}

/**
 * Poslední změna ceny pro dané inzeráty, pokud šlo o pokles.
 * Klíčem je ad_id; inzeráty bez poklesu (žádná historie, poslední změna
 * růst/placeholder) v výsledku chybí. Chybějící tabulka historie
 * (stará DB) vrací prázdný výsledek, aby seznam shod nikdy nespadl.
 */
export const getLatestOfferPriceDrops = async (
  adIds: string[],
): Promise<Record<string, OfferPriceDrop>> => {
  const ids = [...new Set(adIds.filter(Boolean))];
  if (ids.length === 0) return {};
  const latestOnly = (placeholders: string) => `
    SELECT h.ad_id, h.price_value, h.previous_price_value, h.recorded_at
    FROM ad_price_history h
    WHERE h.ad_id IN (${placeholders})
      AND h.id = (
        SELECT h2.id FROM ad_price_history h2
        WHERE h2.ad_id = h.ad_id
        ORDER BY h2.recorded_at DESC, h2.id DESC
        LIMIT 1
      )`;
  let rows: Array<{ ad_id: string; price_value: number | null; previous_price_value: number | null; recorded_at: string }>;
  try {
    if (usingPostgres()) {
      const pool = getPgPool();
      const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
      const res = await pool.query(latestOnly(placeholders), ids);
      rows = res.rows;
    } else {
      const db = await getSqliteDb();
      const placeholders = ids.map(() => '?').join(', ');
      rows = await db.all(latestOnly(placeholders), ids);
    }
  } catch (error: any) {
    if (/no such table/i.test(error?.message || '') || error?.code === '42P01') return {};
    throw error;
  }
  const drops: Record<string, OfferPriceDrop> = {};
  for (const row of rows) {
    const from = row.previous_price_value === null ? null : Number(row.previous_price_value);
    const to = row.price_value === null ? null : Number(row.price_value);
    if (from !== null && to !== null && to < from) {
      drops[row.ad_id] = { from, to, at: new Date(row.recorded_at).toISOString() };
    }
  }
  return drops;
};

/**
 * Normalizace titulku pro detekci duplicit: malá písmena, bez diakritiky,
 * bez interpunkce, sjednocené mezery („iPhone 13 Pro!“ = „iphone 13 pro“).
 */
export const normalizeDuplicateTitle = (title: string): string =>
  normalizeAdText(title)
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export interface DuplicateAdSample {
  id: string;
  title: string;
  price: string | null;
  priceValue: number | null;
  url: string;
  adType: string;
  brand: string | null;
  scrapedAt: string | null;
}

export interface DuplicateAdGroup {
  normalizedTitle: string;
  title: string;
  priceValue: number;
  count: number;
  distinctUrlCount: number;
  ads: DuplicateAdSample[];
}

/** Strop počtu skupin duplicit v jedné odpovědi. */
export const DUPLICATES_MAX_LIMIT = 200;
/** Kolik ukázkových inzerátů se vrací v jedné skupině duplicit. */
export const DUPLICATES_SAMPLE_SIZE = 5;

/**
 * Skupiny pravděpodobně duplicitních inzerátů: stejný normalizovaný
 * titulek a stejná price_value, ale aspoň dvě různé URL. Placeholder
 * ceny (price_value null) a inzeráty bez URL se neporovnávají.
 * Normalizace běží v JS nad kandidáty z DB (titulek není normalizovaný
 * v DB), takže se načítají všechny inzeráty s cenou a URL, volitelně
 * jen jeden typ (adType 'nabidka' = jen nabídky). Inzeráty nemají
 * příznak aktivní/neaktivní, proto jiný filtr aktivity neexistuje.
 * Řazení: největší skupiny první. Stránkování limit/offset se stropem.
 */
export const getDuplicateAdGroups = async (options: {
  adType?: string | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
} = {}): Promise<{ groups: DuplicateAdGroup[]; total: number; limit: number; offset: number }> => {
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 50) || 50, 1), DUPLICATES_MAX_LIMIT);
  const offset = Math.max(Math.floor(options.offset ?? 0) || 0, 0);
  const where = ['price_value IS NOT NULL', 'url IS NOT NULL', "url <> ''"];
  const params: any[] = [];
  if (options.adType) {
    params.push(options.adType);
    where.push(usingPostgres() ? `ad_type = $${params.length}` : 'ad_type = ?');
  }
  const sql = `SELECT id, title, price, price_value, url, ad_type, brand, scraped_at
    FROM ads WHERE ${where.join(' AND ')} ORDER BY scraped_at DESC`;
  let candidates: Array<{
    id: string; title: string; price: string | null; price_value: number;
    url: string; ad_type: string; brand: string | null; scraped_at: string | null;
  }>;
  if (usingPostgres()) {
    const pool = getPgPool();
    candidates = (await pool.query(sql, params)).rows;
  } else {
    const db = await getSqliteDb();
    candidates = await db.all(sql, params);
  }

  const byKey = new Map<string, { normalizedTitle: string; priceValue: number; ads: typeof candidates }>();
  for (const ad of candidates) {
    const normalizedTitle = normalizeDuplicateTitle(ad.title || '');
    if (!normalizedTitle) continue;
    const priceValue = Number(ad.price_value);
    const key = `${normalizedTitle}|${priceValue}`;
    const group = byKey.get(key) || { normalizedTitle, priceValue, ads: [] };
    group.ads.push(ad);
    byKey.set(key, group);
  }

  const groups: DuplicateAdGroup[] = [];
  for (const group of byKey.values()) {
    const distinctUrlCount = new Set(group.ads.map((a) => a.url)).size;
    if (distinctUrlCount < 2) continue;
    groups.push({
      normalizedTitle: group.normalizedTitle,
      title: group.ads[0]?.title || '',
      priceValue: group.priceValue,
      count: group.ads.length,
      distinctUrlCount,
      ads: group.ads.slice(0, DUPLICATES_SAMPLE_SIZE).map((a) => ({
        id: a.id, title: a.title, price: a.price, priceValue: Number(a.price_value),
        url: a.url, adType: a.ad_type, brand: a.brand, scrapedAt: a.scraped_at,
      })),
    });
  }
  groups.sort((a, b) =>
    b.count - a.count
    || b.distinctUrlCount - a.distinctUrlCount
    || a.normalizedTitle.localeCompare(b.normalizedTitle));
  return { groups: groups.slice(offset, offset + limit), total: groups.length, limit, offset };
};

/**
 * Get all ads ordered by scraped_at
 */
export const getAllAds = async (limit = 1000): Promise<AdRow[]> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    const res = await pool.query('SELECT * FROM ads ORDER BY scraped_at DESC LIMIT $1', [limit]);
    return res.rows as AdRow[];
  }

  const db = await getSqliteDb();
  return db.all<AdRow[]>('SELECT * FROM ads ORDER BY scraped_at DESC LIMIT ?', [limit]);
};

/**
 * Get ads by type (nabidka/poptavka)
 */
export const getAdsByType = async (adType: string, limit = 1000): Promise<AdRow[]> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    const res = await pool.query('SELECT * FROM ads WHERE ad_type = $1 ORDER BY scraped_at DESC LIMIT $2', [adType, limit]);
    return res.rows as AdRow[];
  }

  const db = await getSqliteDb();
  return db.all<AdRow[]>('SELECT * FROM ads WHERE ad_type = ? ORDER BY scraped_at DESC LIMIT ?', [adType, limit]);
};

/**
 * Get recent scraped URLs for a brand and type
 */
export const getRecentScrapedUrls = async (brand: string, adType: string, limit = 10): Promise<string[]> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    const res = await pool.query('SELECT url FROM ads WHERE brand = $1 AND ad_type = $2 ORDER BY scraped_at DESC LIMIT $3', [brand, adType, limit]);
    return (res.rows as Array<{ url: string }>).map((r: { url: string }) => r.url);
  }

  const db = await getSqliteDb();
  const rows = await db.all<{ url: string }[]>('SELECT url FROM ads WHERE brand = ? AND ad_type = ? ORDER BY scraped_at DESC LIMIT ?', [brand, adType, limit]);
  return rows.map((r) => r.url);
};

/**
 * Update ad model_ai field
 */
export const updateAdModelAi = async (id: string, model: string): Promise<void> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    await pool.query('UPDATE ads SET model_ai = $1 WHERE id = $2', [model, id]);
    return;
  }

  const db = await getSqliteDb();
  await db.run('UPDATE ads SET model_ai = ? WHERE id = ?', [model, id]);
};

/**
 * Update ad embedding field
 */
export const updateAdEmbedding = async (id: string, embedding: string): Promise<void> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    
    // Získat rozměr vektoru z embeddingu
    let embeddingDim: number | null = null;
    try {
      const embeddingData = JSON.parse(embedding);
      if (Array.isArray(embeddingData)) {
        embeddingDim = embeddingData.length;
      }
    } catch (e) {
      console.error('Failed to parse embedding JSON:', e);
    }
    
    if (embeddingDim !== null) {
      await pool.query(
        'UPDATE ads SET embedding = $1, embedding_dim = $2 WHERE id = $3',
        [embedding, embeddingDim, id]
      );
    } else {
      await pool.query('UPDATE ads SET embedding = $1 WHERE id = $2', [embedding, id]);
    }
    return;
  }

  const db = await getSqliteDb();
  await db.run('UPDATE ads SET embedding = ? WHERE id = ?', [embedding, id]);
};

/**
 * Get ads by brand
 */
export const getAdsByBrand = async (brand: string, adType?: string, limit = 1000): Promise<AdRow[]> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    if (adType) {
      const res = await pool.query('SELECT * FROM ads WHERE brand = $1 AND ad_type = $2 ORDER BY scraped_at DESC LIMIT $3', [brand, adType, limit]);
      return res.rows as AdRow[];
    }
    const res = await pool.query('SELECT * FROM ads WHERE brand = $1 ORDER BY scraped_at DESC LIMIT $2', [brand, limit]);
    return res.rows as AdRow[];
  }

  const db = await getSqliteDb();
  if (adType) {
    return db.all<AdRow[]>('SELECT * FROM ads WHERE brand = ? AND ad_type = ? ORDER BY scraped_at DESC LIMIT ?', [brand, adType, limit]);
  }
  return db.all<AdRow[]>('SELECT * FROM ads WHERE brand = ? ORDER BY scraped_at DESC LIMIT ?', [brand, limit]);
};

/**
 * Get ad by URL
 */
export const getAdByUrl = async (url: string): Promise<AdRow | null> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    const res = await pool.query('SELECT * FROM ads WHERE url = $1', [url]);
    const row = (res.rows as AdRow[])[0];
    return row !== undefined ? row : null;
  }

  const db = await getSqliteDb();
  const row = await db.get<AdRow>('SELECT * FROM ads WHERE url = ?', [url]);
  return row !== undefined ? row : null;
};

/**
 * Get ad by ID
 */
export const getAdById = async (id: string): Promise<AdRow | null> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    const res = await pool.query('SELECT * FROM ads WHERE id = $1', [id]);
    const row = (res.rows as AdRow[])[0];
    return row !== undefined ? row : null;
  }

  const db = await getSqliteDb();
  const row = await db.get<AdRow>('SELECT * FROM ads WHERE id = ?', [id]);
  return row !== undefined ? row : null;
};

/**
 * Delete all ads
 */
export const deleteAllAds = async (): Promise<void> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    await pool.query('DELETE FROM ads');
    return;
  }

  const db = await getSqliteDb();
  await db.run('DELETE FROM ads');
};

/**
 * Get ads count
 */
export const getAdsCount = async (adType?: string): Promise<number> => {
  if (usingPostgres()) {
    const pool = getPgPool();
    if (adType) {
      const res = await pool.query('SELECT COUNT(*) as count FROM ads WHERE ad_type = $1', [adType]);
      return parseInt(res.rows[0]?.count || '0', 10);
    }
    const res = await pool.query('SELECT COUNT(*) as count FROM ads');
    return parseInt(res.rows[0]?.count || '0', 10);
  }

  const db = await getSqliteDb();
  if (adType) {
    const result = await db.get<{ count: number }>('SELECT COUNT(*) as count FROM ads WHERE ad_type = ?', [adType]);
    return result?.count || 0;
  }
  const result = await db.get<{ count: number }>('SELECT COUNT(*) as count FROM ads');
  return result?.count || 0;
};
