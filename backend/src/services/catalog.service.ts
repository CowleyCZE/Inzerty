/**
 * Katalogová služba: čtení inzerátů a shod z DB s filtry, řazením a stránkováním.
 * Kanonický match_key = offerUrl__demandUrl (fallback id).
 */
import { queryAll, queryOne } from '../utils/index.js';
import { usingPostgres } from '../database/connection.js';
import { normalizeLocation, normalizeSimilarityScore, parseRealisticPrice } from '../utils/ad-classification.js';
import { adFreshness, staleRiskFor } from '../utils/freshness.js';
import {
  getAdPriceHistoryRows, getDuplicateAdGroups, getLatestOfferPriceDrops,
  type DuplicateAdGroup, type OfferPriceDrop,
} from '../database/repositories/ads.repository.js';

const ph = (i: number): string => (usingPostgres() ? `$${i}` : '?');

export interface AdsFilter {
  brand?: string | undefined; adType?: string | undefined; source?: string | undefined; search?: string | undefined; location?: string | undefined;
  minPrice?: number | undefined; maxPrice?: number | undefined; limit: number; offset: number; sort?: string | undefined;
}

export const listAds = async (f: AdsFilter): Promise<{ ads: any[]; total: number }> => {
  const where: string[] = [];
  const params: any[] = [];
  const add = (cond: string, value: any) => { params.push(value); where.push(cond.replace('?', ph(params.length))); };
  if (f.brand) add('brand = ?', f.brand);
  if (f.adType) add('ad_type = ?', f.adType);
  if (f.source) add('source = ?', f.source);
  if (f.location) add('LOWER(location) LIKE ?', `%${f.location.toLowerCase()}%`);
  if (f.search) { params.push(`%${f.search.toLowerCase()}%`); where.push(`(LOWER(title) LIKE ${ph(params.length)} OR LOWER(COALESCE(description,'')) LIKE ${ph(params.length)})`); }
  if (f.minPrice !== undefined) add('price_value >= ?', f.minPrice);
  if (f.maxPrice !== undefined) add('price_value <= ?', f.maxPrice);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortMap: Record<string, string> = {
    newest: 'scraped_at DESC', oldest: 'scraped_at ASC',
    price_asc: 'price_value ASC', price_desc: 'price_value DESC', title: 'title ASC',
  };
  const order = sortMap[f.sort || 'newest'] || sortMap.newest;
  const totalRow = await queryOne<any>(`SELECT COUNT(*) AS c FROM ads ${whereSql}`, params, `SELECT COUNT(*) AS c FROM ads ${whereSql}`, params);
  const ads = await queryAll<any>(
    `SELECT id, title, price, price_value, location, description, date_posted, url, image_url, ad_type, brand, scraped_at, source, external_id FROM ads ${whereSql} ORDER BY ${order} LIMIT ${ph(params.length + 1)} OFFSET ${ph(params.length + 2)}`,
    [...params, f.limit, f.offset],
    `SELECT id, title, price, price_value, location, description, date_posted, url, image_url, ad_type, brand, scraped_at, source, external_id FROM ads ${whereSql} ORDER BY ${order} LIMIT ${ph(params.length + 1)} OFFSET ${ph(params.length + 2)}`,
    [...params, f.limit, f.offset],
  );
  // Stará data: lokalita slepená s PSČ a placeholder ceny se normalizují při čtení.
  for (const ad of ads) {
    if (ad.location) ad.location = normalizeLocation(ad.location);
    ad.price_value = parseRealisticPrice(ad.price_value ?? ad.price);
  }
  return { ads, total: Number(totalRow?.c || 0) };
};

export const getAd = async (idOrUrl: string): Promise<any | null> => {
  const ad = await queryOne<any>(
    'SELECT * FROM ads WHERE id = ? OR url = ? LIMIT 1', [idOrUrl, idOrUrl],
    'SELECT * FROM ads WHERE id = $1 OR url = $1 LIMIT 1', [idOrUrl],
  );
  if (ad) {
    if (ad.location) ad.location = normalizeLocation(ad.location);
    ad.price_value = parseRealisticPrice(ad.price_value ?? ad.price);
  }
  return ad;
};

export interface AdPriceHistoryResult {
  ad: { id: string; title: string; url: string; price: string | null; priceValue: number | null; adType: string; brand: string };
  history: Array<{
    id: number; url: string | null; price: string | null;
    priceValue: number | null; previousPriceValue: number | null; recordedAt: string;
  }>;
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  nextOffset: number | null;
}

/**
 * Historie cen inzerátu podle id nebo URL (právě jeden z parametrů;
 * validaci dělá volající). Null = inzerát nenalezen. Záznamy od
 * nejnovějšího, limit se stropem v repository.
 */
export const getAdPriceHistory = async (options: {
  id?: string | undefined; url?: string | undefined; limit?: number | undefined; offset?: number | undefined;
}): Promise<AdPriceHistoryResult | null> => {
  const ad = await getAd(String(options.id || options.url || ''));
  if (!ad) return null;
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 50) || 50, 1), 200);
  const offset = Math.max(Math.floor(options.offset ?? 0) || 0, 0);
  const { rows, total } = await getAdPriceHistoryRows(ad.id, limit, offset);
  return {
    ad: {
      id: ad.id, title: ad.title, url: ad.url, price: ad.price,
      priceValue: ad.price_value, adType: ad.ad_type, brand: ad.brand,
    },
    history: rows.map((row) => ({
      id: row.id, url: row.url, price: row.price,
      priceValue: row.price_value === null ? null : Number(row.price_value),
      previousPriceValue: row.previous_price_value === null ? null : Number(row.previous_price_value),
      recordedAt: new Date(row.recorded_at).toISOString(),
    })),
    total,
    limit,
    offset,
    hasMore: offset + limit < total,
    nextOffset: offset + limit < total ? offset + limit : null,
  };
};

/**
 * Skupiny pravděpodobně duplicitních inzerátů (stejný normalizovaný
 * titulek a cena, různé URL). Volitelně jen nabídky/poptávky přes
 * adType; stránkování se stropem řeší repository.
 */
export const listDuplicateAds = async (options: {
  adType?: string | undefined; limit?: number | undefined; offset?: number | undefined;
} = {}): Promise<{ groups: DuplicateAdGroup[]; total: number; limit: number; offset: number }> =>
  getDuplicateAdGroups(options);

export interface MatchesFilter {
  brand?: string | undefined; search?: string | undefined; minProfit?: number | undefined; hideResolved?: boolean | undefined;
  status?: string | undefined; limit: number; offset: number; sort?: string | undefined;
}

const MATCH_SELECT = `
  SELECT m.id, m.similarity_score, m.is_ai_match, m.created_at,
    (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id)) AS match_key,
    a1.id AS offer_id, a1.title AS offer_title, a1.price AS offer_price, a1.price_value AS offer_price_value,
    a1.location AS offer_location, a1.url AS offer_url, a1.brand AS offer_brand, a1.image_url AS offer_image,
    a1.date_posted AS offer_date_posted, a1.posted_at AS offer_posted_at, a1.scraped_at AS offer_scraped_at,
    a2.id AS demand_id, a2.title AS demand_title, a2.price AS demand_price, a2.price_value AS demand_price_value,
    a2.location AS demand_location, a2.url AS demand_url, a2.brand AS demand_brand,
    a2.date_posted AS demand_date_posted, a2.posted_at AS demand_posted_at, a2.scraped_at AS demand_scraped_at,
    (COALESCE(a2.price_value,0) - COALESCE(a1.price_value,0)) AS arbitrage_score,
    mm.status AS meta_status, mm.priority AS meta_priority, mm.resolved AS meta_resolved, mm.note AS meta_note
  FROM matches m
  JOIN ads a1 ON a1.id = m.offer_id
  JOIN ads a2 ON a2.id = m.demand_id
  LEFT JOIN match_meta mm ON mm.match_key = (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id))`;

export const listMatches = async (f: MatchesFilter): Promise<{ matches: any[]; total: number }> => {
  const where: string[] = [];
  const params: any[] = [];
  const add = (cond: string, value: any) => { params.push(value); where.push(cond.replace('?', ph(params.length))); };
  if (f.brand) add('a1.brand = ?', f.brand);
  if (f.search) { params.push(`%${f.search.toLowerCase()}%`); where.push(`(LOWER(a1.title) LIKE ${ph(params.length)} OR LOWER(a2.title) LIKE ${ph(params.length)})`); }
  if (f.minProfit !== undefined) add('(COALESCE(a2.price_value,0) - COALESCE(a1.price_value,0)) >= ?', f.minProfit);
  if (f.hideResolved) where.push(usingPostgres() ? '(mm.resolved IS NULL OR mm.resolved = FALSE)' : '(mm.resolved IS NULL OR mm.resolved = 0)');
  if (f.status) add('mm.status = ?', f.status);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortMap: Record<string, string> = {
    profit_desc: 'arbitrage_score DESC', profit_asc: 'arbitrage_score ASC',
    similarity: 'm.similarity_score DESC', newest: 'm.created_at DESC',
  };
  const order = sortMap[f.sort || 'profit_desc'] || sortMap.profit_desc;
  const countSql = `SELECT COUNT(*) AS c FROM matches m JOIN ads a1 ON a1.id=m.offer_id JOIN ads a2 ON a2.id=m.demand_id LEFT JOIN match_meta mm ON mm.match_key=(COALESCE(a1.url,a1.id)||'__'||COALESCE(a2.url,a2.id)) ${whereSql}`;
  const totalRow = await queryOne<any>(countSql, params, countSql, params);
  const sql = `${MATCH_SELECT} ${whereSql} ORDER BY ${order} LIMIT ${ph(params.length + 1)} OFFSET ${ph(params.length + 2)}`;
  const rows = await queryAll<any>(sql, [...params, f.limit, f.offset], sql, [...params, f.limit, f.offset]);
  const drops = await getLatestOfferPriceDrops(rows.map((r) => r.offer_id));
  return { matches: rows.map((r) => shapeMatch(r, drops[r.offer_id] ?? null)), total: Number(totalRow?.c || 0) };
};

const shapeMatch = (row: any, offerPriceDrop: OfferPriceDrop | null = null) => {
  // Čerstvost (bod C): aditivní pole, scoring se nemění.
  const offerFreshness = adFreshness({
    date_posted: row.offer_date_posted, posted_at: row.offer_posted_at, scraped_at: row.offer_scraped_at,
  });
  const demandFreshness = adFreshness({
    date_posted: row.demand_date_posted, posted_at: row.demand_posted_at, scraped_at: row.demand_scraped_at,
  });
  return {

  matchKey: row.match_key,
  // Škála 0–100; staré záznamy 0–1 se přepočítají na procenta.
  similarityScore: normalizeSimilarityScore(row.similarity_score),
  isAiMatch: !!row.is_ai_match,
  arbitrageScore: Math.max(0, (parseRealisticPrice(row.demand_price_value ?? row.demand_price) ?? 0) - (parseRealisticPrice(row.offer_price_value ?? row.offer_price) ?? 0)),
  expectedNetProfit: Math.max(0, Math.round(Number(row.arbitrage_score || 0) - 400)),
  offer: { id: row.offer_id, title: row.offer_title, price: row.offer_price, priceValue: parseRealisticPrice(row.offer_price_value ?? row.offer_price), location: normalizeLocation(row.offer_location), url: row.offer_url, brand: row.offer_brand, imageUrl: row.offer_image },
  demand: { id: row.demand_id, title: row.demand_title, price: row.demand_price, priceValue: parseRealisticPrice(row.demand_price_value ?? row.demand_price), location: normalizeLocation(row.demand_location), url: row.demand_url, brand: row.demand_brand },
  meta: { status: row.meta_status || 'new', priority: row.meta_priority || 'medium', resolved: !!row.meta_resolved, note: row.meta_note || '' },
  // Aditivní příznak: poslední změna ceny nabídky byla pokles {from,to,at}, jinak null.
  offerPriceDrop,
  createdAt: row.created_at,
  offerAgeDays: offerFreshness.ageDays,
  demandAgeDays: demandFreshness.ageDays,
  offerLastSeenDaysAgo: offerFreshness.lastSeenDaysAgo,
  demandLastSeenDaysAgo: demandFreshness.lastSeenDaysAgo,
  staleRisk: staleRiskFor(offerFreshness, demandFreshness),
  };
};

export const getMatch = async (matchKey: string): Promise<any | null> => {
  const sql = `${MATCH_SELECT} WHERE (COALESCE(a1.url,a1.id)||'__'||COALESCE(a2.url,a2.id)) = ${ph(1)} OR (m.offer_id||'__'||m.demand_id) = ${ph(1)} LIMIT 1`;
  const row = await queryOne<any>(sql, [matchKey], sql, [matchKey]);
  if (!row) return null;
  const drops = await getLatestOfferPriceDrops([row.offer_id]);
  return shapeMatch(row, drops[row.offer_id] ?? null);
};
