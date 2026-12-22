/**
 * Ads Repository
 * 
 * Database operations for the 'ads' table
 */

import { getSqliteDb, getPgPool, usingPostgres } from '../connection.js';
import type { AdRow } from '../types.js';
import { normalizeLocation } from '../../utils/ad-classification.js';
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
    const existing = await pool.query('SELECT id FROM ads WHERE id = $1', [ad.id]);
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
    return existing.rows.length > 0 ? 'updated' : 'inserted';
  }

  const db = await getSqliteDb();
  const existing = await db.get<{ id: string }>('SELECT id FROM ads WHERE id = ?', [ad.id]);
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
  return existing ? 'updated' : 'inserted';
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
