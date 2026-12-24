/**
 * Čerstvost inzerátů (dávka 3, bod C) — jen expozice v seznamu shod a
 * v digestu; scoring v matching.service.ts se nemění.
 *
 * Časová pole ads:
 * - date_posted: surový text z Bazoše („[25.1. 2026]“, „Dnes“, ISO…),
 * - posted_at: normalizované ISO datum zveřejnění (může být fallback
 *   na scraped_at, viz ads.repository),
 * - scraped_at: poslední scrape/upsert = prakticky „naposledy viděno“
 *   (samostatné last_seen per inzerát neexistuje; checkpointy jsou
 *   per značka+typ).
 *
 * Relativní date_posted („Dnes“, „Včera“, „před 3 dny“) se kotví ke
 * scraped_at, ne k dnešku — jinak by starý záznam vypadal pořád čerstvý.
 */

export type StaleRisk = 'low' | 'medium' | 'high';

export interface AdFreshness {
  /** Stáří inzerátu ve dnech (floor), null když datum nejde určit. */
  ageDays: number | null;
  /** Kolik dní uplynulo od posledního vidění (scraped_at), null = neznámé. */
  lastSeenDaysAgo: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Prahy staleRisk: podle stáří staršího z páru a posledního vidění. */
export const STALE_RISK_THRESHOLDS = {
  mediumAgeDays: 14,
  highAgeDays: 30,
  mediumLastSeenDays: 7,
  highLastSeenDays: 14,
} as const;

const toDate = (value: unknown): Date | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * Parsuje date_posted: ISO, české „25.1. 2026“ (i v hranatých závorkách)
 * a relativní tvary kotvené k `anchor` (scraped_at, jinak now).
 */
export const parseAdPostedDate = (
  value: unknown,
  anchor: Date = new Date(),
): Date | null => {
  if (value instanceof Date) return toDate(value);
  if (typeof value !== 'string' || !value.trim()) return null;
  const str = value.toLowerCase().trim();

  if (str.includes('dnes') || str.includes('today')) return new Date(anchor);
  if (str.includes('včera') || str.includes('vcera') || str.includes('yesterday')) {
    return new Date(anchor.getTime() - DAY_MS);
  }
  const relative = str.match(/před\s+(\d+)\s*(hodin\w*|dn\w*|týdn\w*|tydn\w*)/);
  if (relative?.[1] && relative[2]) {
    const amount = Number(relative[1]);
    const unitMs = relative[2].startsWith('hodin')
      ? 60 * 60 * 1000
      : relative[2].startsWith('t') ? 7 * DAY_MS : DAY_MS;
    return new Date(anchor.getTime() - amount * unitMs);
  }
  // Bazoš: „[25.1. 2026]“ / „25.1. 2026“ — poledne kvůli časovým pásmům.
  const czech = str.match(/(\d{1,2})\.(\d{1,2})\.\s*(\d{4})/);
  if (czech?.[1] && czech[2] && czech[3]) {
    const date = new Date(Number(czech[3]), Number(czech[2]) - 1, Number(czech[1]), 12, 0, 0);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return toDate(value);
};

const daysBetween = (from: Date, to: Date): number =>
  Math.max(0, Math.floor((to.getTime() - from.getTime()) / DAY_MS));

/** Čerstvost jednoho inzerátu z jeho časových polí. */
export const adFreshness = (
  ad: { date_posted?: unknown; posted_at?: unknown; scraped_at?: unknown },
  now: Date = new Date(),
): AdFreshness => {
  const scrapedAt = toDate(ad.scraped_at);
  // date_posted má přednost: posted_at umí být fallback na scraped_at.
  const postedAt =
    parseAdPostedDate(ad.date_posted, scrapedAt ?? now) ??
    toDate(ad.posted_at) ??
    scrapedAt;
  return {
    ageDays: postedAt ? daysBetween(postedAt, now) : null,
    lastSeenDaysAgo: scrapedAt ? daysBetween(scrapedAt, now) : null,
  };
};

/**
 * Riziko, že shoda už neplatí (inzerát zmizel/prodal se):
 * high = starší inzerát > 30 dní, nebo > 14 dní neviděný;
 * medium = > 14 dní starý, nebo > 7 dní neviděný, nebo stáří neznámé;
 * jinak low.
 */
export const staleRiskFor = (offer: AdFreshness, demand: AdFreshness): StaleRisk => {
  const ages = [offer.ageDays, demand.ageDays];
  const lastSeen = [offer.lastSeenDaysAgo, demand.lastSeenDaysAgo];
  const maxAge = ages.some((v) => v === null) ? null : Math.max(...(ages as number[]));
  const knownLastSeen = lastSeen.filter((v): v is number => v !== null);
  const maxLastSeen = knownLastSeen.length ? Math.max(...knownLastSeen) : null;

  if (
    (maxAge !== null && maxAge > STALE_RISK_THRESHOLDS.highAgeDays) ||
    (maxLastSeen !== null && maxLastSeen > STALE_RISK_THRESHOLDS.highLastSeenDays)
  ) return 'high';
  if (
    maxAge === null ||
    maxAge > STALE_RISK_THRESHOLDS.mediumAgeDays ||
    (maxLastSeen !== null && maxLastSeen > STALE_RISK_THRESHOLDS.mediumLastSeenDays)
  ) return 'medium';
  return 'low';
};
