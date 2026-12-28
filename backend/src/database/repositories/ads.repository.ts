/**
 * Ads Repository
 * 
 * Database operations for the 'ads' table
 */

import { getSqliteDb } from '../connection.js';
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
  const adUrl = ad.link || ad.url || null;

  const source = ad.source || 'bazos_cz';
  const externalId = ad.external_id || ad.id;
  const location = ad.location ? normalizeLocation(ad.location) : null;

  // Pokud posted_at není platné datum, použijeme scraped_at jako fallback.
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
    ad.title ?? '',
    ad.price ?? null,
    safePriceValue,
    location,
    ad.description || null,
    ad.date_posted ?? null,
    adUrl,
    ad.image_url || '',
    ad.ad_type ?? null,
    ad.brand ?? null,
    scrapedAt,
    '',
    null,
    source,
    externalId,
    postedAt,
    sellerInfo,
    metadata,
  ];

  

  const db = await getSqliteDb();
  // Identita inzerátu je URL, ne jen id (INZ-03): hlavní cesta ukládá
  // id = URL, multi-platform cesta id = numerické external_id. Stejný
  // inzerát z obou cest má jiné id, ale stejnou URL – bez dohledání
  // podle URL by druhý zápis spadl na UNIQUE(url, ad_type) místo update.
  // Naopak stejné numerické id z CZ a SK (jiná URL) jsou dva inzeráty:
  // druhý nesmí přepsat první, dostane vlastní id odvozené z URL.
  type ExistingRow = { id: string; url: string | null; price_value: number | null };
  const byId = await db.get<ExistingRow>('SELECT id, url, price_value FROM ads WHERE id = ?', [ad.id]);
  const byUrl = adUrl
    ? await db.get<ExistingRow>('SELECT id, url, price_value FROM ads WHERE url = ? ORDER BY rowid LIMIT 1', [adUrl])
    : undefined;
  const idCollision = Boolean(byId && adUrl && byId.url && byId.url !== adUrl && !byUrl);
  const existing = byUrl ?? (idCollision ? undefined : byId);
  let effectiveId = existing?.id ?? ad.id;
  if (idCollision && adUrl) {
    for (const candidate of [adUrl, `${source}:${ad.id}`, `${source}:${ad.id}:${adUrl}`]) {
      const taken = await db.get<{ id: string }>('SELECT id FROM ads WHERE id = ?', [candidate]);
      if (!taken) { effectiveId = candidate; break; }
    }
  }
  params[0] = effectiveId;
  await db.run(
    `INSERT INTO ads (id, title, price, price_value, location, description, date_posted, url, image_url, ad_type, brand, scraped_at, model_ai, embedding, source, external_id, posted_at, seller_info, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       -- Chybějící volitelná pole (''/NULL) nesmí při update smazat
       -- dříve uložené hodnoty (INZ-03), stejně jako už image_url.
       title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE ads.title END,
       price = COALESCE(excluded.price, ads.price),
       price_value = CASE WHEN excluded.price IS NOT NULL THEN excluded.price_value ELSE ads.price_value END,
       location = COALESCE(excluded.location, ads.location),
       description = COALESCE(excluded.description, ads.description),
       date_posted = COALESCE(excluded.date_posted, ads.date_posted),
       url = COALESCE(excluded.url, ads.url),
       image_url = CASE WHEN excluded.image_url <> '' THEN excluded.image_url ELSE ads.image_url END,
       ad_type = COALESCE(excluded.ad_type, ads.ad_type),
       brand = COALESCE(excluded.brand, ads.brand),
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
      adId: effectiveId, url: adUrl, price: ad.price ?? null,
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
    const db = await getSqliteDb();
const placeholders = ids.map(() => '?').join(', ');
rows = await db.all(latestOnly(placeholders), ids);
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
    where.push('ad_type = ?');
  }
  const sql = `SELECT id, title, price, price_value, url, ad_type, brand, scraped_at
    FROM ads WHERE ${where.join(' AND ')} ORDER BY scraped_at DESC`;
  let candidates: Array<{
    id: string; title: string; price: string | null; price_value: number;
    url: string; ad_type: string; brand: string | null; scraped_at: string | null;
  }>;
  const db = await getSqliteDb();
candidates = await db.all(sql, params);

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
  

  const db = await getSqliteDb();
  return db.all<AdRow[]>('SELECT * FROM ads ORDER BY scraped_at DESC LIMIT ?', [limit]);
};

/**
 * Get ads by type (nabidka/poptavka)
 */
export const getAdsByType = async (adType: string, limit = 1000): Promise<AdRow[]> => {
  

  const db = await getSqliteDb();
  return db.all<AdRow[]>('SELECT * FROM ads WHERE ad_type = ? ORDER BY scraped_at DESC LIMIT ?', [adType, limit]);
};

/**
 * Get recent scraped URLs for a brand and type
 */
export const getRecentScrapedUrls = async (brand: string, adType: string, limit = 10): Promise<string[]> => {
  

  const db = await getSqliteDb();
  const rows = await db.all<{ url: string }[]>('SELECT url FROM ads WHERE brand = ? AND ad_type = ? ORDER BY scraped_at DESC LIMIT ?', [brand, adType, limit]);
  return rows.map((r) => r.url);
};

/**
 * Update ad model_ai field
 */
export const updateAdModelAi = async (id: string, model: string): Promise<void> => {
  

  const db = await getSqliteDb();
  await db.run('UPDATE ads SET model_ai = ? WHERE id = ?', [model, id]);
};

/**
 * Update ad embedding field
 */
export const updateAdEmbedding = async (id: string, embedding: string): Promise<void> => {
  let embeddingDim: number | null = null;
  try {
    const parsed = JSON.parse(embedding);
    if (Array.isArray(parsed)) embeddingDim = parsed.length;
  } catch { /* neplatný embedding: dimenze zůstane NULL */ }
  const db = await getSqliteDb();
  await db.run(
    'UPDATE ads SET embedding = ?, embedding_dim = ? WHERE id = ?',
    [embedding, embeddingDim, id],
  );
};

/**
 * Get ads by brand
 */
export const getAdsByBrand = async (brand: string, adType?: string, limit = 1000): Promise<AdRow[]> => {
  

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
  

  const db = await getSqliteDb();
  const row = await db.get<AdRow>('SELECT * FROM ads WHERE url = ?', [url]);
  return row !== undefined ? row : null;
};

/**
 * Get ad by ID
 */
export const getAdById = async (id: string): Promise<AdRow | null> => {
  

  const db = await getSqliteDb();
  const row = await db.get<AdRow>('SELECT * FROM ads WHERE id = ?', [id]);
  return row !== undefined ? row : null;
};

/**
 * Delete all ads
 */
export const deleteAllAds = async (): Promise<void> => {
  

  const db = await getSqliteDb();
  await db.run('DELETE FROM ads');
};

/**
 * Get ads count
 */
export const getAdsCount = async (adType?: string): Promise<number> => {
  

  const db = await getSqliteDb();
  if (adType) {
    const result = await db.get<{ count: number }>('SELECT COUNT(*) as count FROM ads WHERE ad_type = ?', [adType]);
    return result?.count || 0;
  }
  const result = await db.get<{ count: number }>('SELECT COUNT(*) as count FROM ads');
  return result?.count || 0;
};
