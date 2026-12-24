/**
 * Souhrnný digest (dávka 3, bod G) — jedním voláním přehled pro ranní
 * digest: počty inzerátů, aktivní shody, TOP shody podle čistého zisku,
 * kandidáti na alert, pipeline obchodů a follow-upy po splatnosti.
 * Jen čtení: nic se neodesílá ani nezapisuje (prioritní skóre se počítá
 * bez persistování, na rozdíl od inzerty_priority_calculate).
 *
 * Alert logika v kódu (alerts.controller notifyTopMatches):
 * arbitrageScore >= minProfit (výchozí 1500) a
 * (overallScore || realOpportunityScore) >= minScore (výchozí 70).
 * overallScore je prioritní skóre (priority.controller), realOpportunityScore
 * vzniká jen při porovnání a v DB se neukládá — digest proto počítá
 * overallScore stejně jako prioritní dashboard. Podle zadání dávky se
 * práh zisku bere z čistého zisku expectedNetProfit (= arbitrageScore - 400,
 * stejně jako v katalogu shod), tedy přísněji než notifyTopMatches:
 * kandidát digestu vždy splní i ziskovou podmínku alertu.
 * Texty inzerátů ve výsledku jsou nedůvěryhodná data třetích stran.
 */
import { getDealPipeline } from '../database.js';
import { queryAll } from '../utils/db-helpers.js';
import { usingPostgres } from '../database/connection.js';
import { normalizeLocation, normalizeSimilarityScore, parseRealisticPrice } from '../utils/ad-classification.js';
import { adFreshness, staleRiskFor, type StaleRisk } from '../utils/freshness.js';
import { getPriorityScore } from '../controllers/priority.controller.js';

export const DIGEST_DEFAULT_LIMIT = 5;
export const DIGEST_MAX_LIMIT = 50;
export const ALERT_MIN_NET_PROFIT = 1500;
export const ALERT_MIN_SCORE = 70;

export const clampDigestLimit = (limit?: number | null): number => {
  const n = Math.floor(Number(limit ?? DIGEST_DEFAULT_LIMIT));
  if (!Number.isFinite(n) || n < 1) return DIGEST_DEFAULT_LIMIT;
  return Math.min(n, DIGEST_MAX_LIMIT);
};

export interface DigestMatch {
  matchKey: string;
  offer: { id: string; title: string; url: string | null; brand: string | null; priceValue: number | null; location: string };
  demand: { id: string; title: string; url: string | null; brand: string | null; priceValue: number | null; location: string };
  arbitrageScore: number;
  expectedNetProfit: number;
  similarityScore: number;
  /** Prioritní skóre; počítá se jen pro TOP a ziskově způsobilé kandidáty. */
  overallScore: number | null;
  metaStatus: string;
  offerAgeDays: number | null;
  demandAgeDays: number | null;
  offerLastSeenDaysAgo: number | null;
  demandLastSeenDaysAgo: number | null;
  staleRisk: StaleRisk;
  riskFlags: string[];
}

const ACTIVE_WHERE = (resolvedFalse: string) =>
  `COALESCE(mm.status, 'new') <> 'stale' AND COALESCE(mm.resolved, ${resolvedFalse}) = ${resolvedFalse}`;

const riskFlagsFor = (m: {
  similarityScore: number;
  staleRisk: StaleRisk;
  expectedNetProfit: number;
  demandPriceValue: number | null;
  fraudRiskLevel: string | null;
  fraudRiskScore: number | null;
}): string[] => {
  const flags: string[] = [];
  if (m.fraudRiskLevel && ['medium', 'high', 'critical'].includes(m.fraudRiskLevel)) {
    flags.push(`fraud_risk_${m.fraudRiskLevel}`);
  } else if (m.fraudRiskScore !== null && m.fraudRiskScore >= 50) {
    flags.push('fraud_risk_high');
  }
  if (m.staleRisk !== 'low') flags.push(`stale_risk_${m.staleRisk}`);
  if (m.similarityScore < 60) flags.push('low_similarity');
  // Podezřele vysoká marže (čistý zisk přes 60 % poptávané ceny).
  if (m.demandPriceValue && m.expectedNetProfit > 0.6 * m.demandPriceValue) {
    flags.push('unrealistic_margin');
  }
  return flags;
};

export const getDigestSummary = async (options: { limit?: number | null } = {}) => {
  const limit = clampDigestLimit(options.limit);
  const now = new Date();
  const resolvedFalse = usingPostgres() ? 'false' : '0';

  const [adRows, matchCountRows, matchRows, pipeline, metaFollowups, scheduleFollowups] =
    await Promise.all([
      queryAll<any>(
        `SELECT COALESCE(source, 'unknown') AS source, ad_type, COUNT(*) AS c
         FROM ads GROUP BY COALESCE(source, 'unknown'), ad_type`,
        [],
        `SELECT COALESCE(source, 'unknown') AS source, ad_type, COUNT(*) AS c
         FROM ads GROUP BY COALESCE(source, 'unknown'), ad_type`,
        [],
      ),
      queryAll<any>(
        `SELECT COUNT(*) AS total,
           SUM(CASE WHEN ${ACTIVE_WHERE(resolvedFalse)} THEN 1 ELSE 0 END) AS active
         FROM matches m
         JOIN ads a1 ON a1.id = m.offer_id
         JOIN ads a2 ON a2.id = m.demand_id
         LEFT JOIN match_meta mm ON mm.match_key = (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id))`,
        [],
        `SELECT COUNT(*) AS total,
           SUM(CASE WHEN ${ACTIVE_WHERE(resolvedFalse)} THEN 1 ELSE 0 END) AS active
         FROM matches m
         JOIN ads a1 ON a1.id = m.offer_id
         JOIN ads a2 ON a2.id = m.demand_id
         LEFT JOIN match_meta mm ON mm.match_key = (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id))`,
        [],
      ),
      queryAll<any>(
        `SELECT m.similarity_score, m.created_at,
           (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id)) AS match_key,
           a1.id AS offer_id, a1.title AS offer_title, a1.price AS offer_price,
           a1.price_value AS offer_price_value, a1.location AS offer_location,
           a1.url AS offer_url, a1.brand AS offer_brand,
           a1.date_posted AS offer_date_posted, a1.posted_at AS offer_posted_at, a1.scraped_at AS offer_scraped_at,
           a2.id AS demand_id, a2.title AS demand_title, a2.price AS demand_price,
           a2.price_value AS demand_price_value, a2.location AS demand_location,
           a2.url AS demand_url, a2.brand AS demand_brand,
           a2.date_posted AS demand_date_posted, a2.posted_at AS demand_posted_at, a2.scraped_at AS demand_scraped_at,
           mm.status AS meta_status, mm.priority AS meta_priority,
           mm.resolved AS meta_resolved, mm.last_action_at AS meta_last_action_at,
           mm.follow_up_at AS meta_follow_up_at,
           fh.risk_level AS fraud_risk_level, fh.risk_score AS fraud_risk_score
         FROM matches m
         JOIN ads a1 ON a1.id = m.offer_id
         JOIN ads a2 ON a2.id = m.demand_id
         LEFT JOIN match_meta mm ON mm.match_key = (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id))
         LEFT JOIN fraud_analysis_history fh ON fh.id = (
           SELECT fh2.id FROM fraud_analysis_history fh2
           WHERE fh2.match_key = (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id))
             AND COALESCE(fh2.is_resolved, ${resolvedFalse}) = ${resolvedFalse}
           ORDER BY fh2.analyzed_at DESC, fh2.id DESC LIMIT 1
         )
         WHERE ${ACTIVE_WHERE(resolvedFalse)}`,
        [],
        `SELECT m.similarity_score, m.created_at,
           (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id)) AS match_key,
           a1.id AS offer_id, a1.title AS offer_title, a1.price AS offer_price,
           a1.price_value AS offer_price_value, a1.location AS offer_location,
           a1.url AS offer_url, a1.brand AS offer_brand,
           a1.date_posted AS offer_date_posted, a1.posted_at AS offer_posted_at, a1.scraped_at AS offer_scraped_at,
           a2.id AS demand_id, a2.title AS demand_title, a2.price AS demand_price,
           a2.price_value AS demand_price_value, a2.location AS demand_location,
           a2.url AS demand_url, a2.brand AS demand_brand,
           a2.date_posted AS demand_date_posted, a2.posted_at AS demand_posted_at, a2.scraped_at AS demand_scraped_at,
           mm.status AS meta_status, mm.priority AS meta_priority,
           mm.resolved AS meta_resolved, mm.last_action_at AS meta_last_action_at,
           mm.follow_up_at AS meta_follow_up_at,
           fh.risk_level AS fraud_risk_level, fh.risk_score AS fraud_risk_score
         FROM matches m
         JOIN ads a1 ON a1.id = m.offer_id
         JOIN ads a2 ON a2.id = m.demand_id
         LEFT JOIN match_meta mm ON mm.match_key = (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id))
         LEFT JOIN fraud_analysis_history fh ON fh.id = (
           SELECT fh2.id FROM fraud_analysis_history fh2
           WHERE fh2.match_key = (COALESCE(a1.url, a1.id) || '__' || COALESCE(a2.url, a2.id))
             AND COALESCE(fh2.is_resolved, ${resolvedFalse}) = ${resolvedFalse}
           ORDER BY fh2.analyzed_at DESC, fh2.id DESC LIMIT 1
         )
         WHERE ${ACTIVE_WHERE(resolvedFalse)}`,
        [],
      ),
      getDealPipeline(),
      queryAll<any>(
        `SELECT follow_up_at, follow_up_state FROM match_meta
         WHERE follow_up_at IS NOT NULL AND follow_up_at <> '' AND COALESCE(resolved, 0) = 0`,
        [],
        `SELECT follow_up_at, follow_up_state FROM match_meta
         WHERE follow_up_at IS NOT NULL AND follow_up_at <> '' AND COALESCE(resolved, false) = false`,
        [],
      ),
      queryAll<any>(
        `SELECT scheduled_at FROM followup_schedule WHERE status IN ('pending', 'claimed')`,
        [],
        `SELECT scheduled_at FROM followup_schedule WHERE status IN ('pending', 'claimed')`,
        [],
      ),
    ]);

  // --- Inzeráty: nabídky/poptávky celkem a podle zdroje ---
  const bySourceMap = new Map<string, { source: string; total: number; offers: number; demands: number; other: number }>();
  let offers = 0;
  let demands = 0;
  let other = 0;
  for (const row of adRows) {
    const count = Number(row.c || 0);
    const source = String(row.source || 'unknown');
    const entry = bySourceMap.get(source) ?? { source, total: 0, offers: 0, demands: 0, other: 0 };
    entry.total += count;
    if (row.ad_type === 'nabidka') { entry.offers += count; offers += count; }
    else if (row.ad_type === 'poptavka') { entry.demands += count; demands += count; }
    else { entry.other += count; other += count; }
    bySourceMap.set(source, entry);
  }

  // --- Aktivní shody seřazené podle čistého zisku ---
  const shaped: Array<{ digest: DigestMatch; row: any }> = matchRows.map((row: any) => {
    const offerPriceValue = parseRealisticPrice(row.offer_price_value ?? row.offer_price);
    const demandPriceValue = parseRealisticPrice(row.demand_price_value ?? row.demand_price);
    const arbitrageScore = Math.max(0, (demandPriceValue ?? 0) - (offerPriceValue ?? 0));
    const expectedNetProfit = Math.max(0, Math.round(arbitrageScore - 400));
    const similarityScore = normalizeSimilarityScore(row.similarity_score);
    const offerFreshness = adFreshness({
      date_posted: row.offer_date_posted, posted_at: row.offer_posted_at, scraped_at: row.offer_scraped_at,
    }, now);
    const demandFreshness = adFreshness({
      date_posted: row.demand_date_posted, posted_at: row.demand_posted_at, scraped_at: row.demand_scraped_at,
    }, now);
    const staleRisk = staleRiskFor(offerFreshness, demandFreshness);
    const digest: DigestMatch = {
      matchKey: row.match_key,
      offer: {
        id: row.offer_id, title: row.offer_title, url: row.offer_url ?? null,
        brand: row.offer_brand ?? null, priceValue: offerPriceValue,
        location: normalizeLocation(row.offer_location),
      },
      demand: {
        id: row.demand_id, title: row.demand_title, url: row.demand_url ?? null,
        brand: row.demand_brand ?? null, priceValue: demandPriceValue,
        location: normalizeLocation(row.demand_location),
      },
      arbitrageScore,
      expectedNetProfit,
      similarityScore,
      overallScore: null,
      metaStatus: row.meta_status || 'new',
      offerAgeDays: offerFreshness.ageDays,
      demandAgeDays: demandFreshness.ageDays,
      offerLastSeenDaysAgo: offerFreshness.lastSeenDaysAgo,
      demandLastSeenDaysAgo: demandFreshness.lastSeenDaysAgo,
      staleRisk,
      riskFlags: riskFlagsFor({
        similarityScore, staleRisk, expectedNetProfit, demandPriceValue,
        fraudRiskLevel: row.fraud_risk_level ?? null,
        fraudRiskScore: row.fraud_risk_score === null || row.fraud_risk_score === undefined
          ? null : Number(row.fraud_risk_score),
      }),
    };
    return { digest, row };
  }).sort((a, b) =>
    (b.digest.expectedNetProfit - a.digest.expectedNetProfit) ||
    (b.digest.similarityScore - a.digest.similarityScore));

  // overallScore jen tam, kde na něm záleží: TOP seznam + ziskově
  // způsobilí kandidáti na alert (výpočet sahá do DB per shoda).
  const top = shaped.slice(0, limit);
  const profitEligible = shaped.filter((s) => s.digest.expectedNetProfit >= ALERT_MIN_NET_PROFIT);
  const toScore = new Map<string, { digest: DigestMatch; row: any }>();
  for (const item of [...top, ...profitEligible]) toScore.set(item.digest.matchKey, item);
  await Promise.all([...toScore.values()].map(async ({ digest, row }) => {
    const score = await getPriorityScore({
      matchKey: digest.matchKey,
      offer: {
        id: row.offer_id, title: row.offer_title, price: row.offer_price,
        price_value: row.offer_price_value, location: row.offer_location, url: row.offer_url,
      },
      demand: {
        id: row.demand_id, title: row.demand_title, price: row.demand_price,
        price_value: row.demand_price_value, location: row.demand_location, url: row.demand_url,
      },
      meta: row.meta_status || row.meta_last_action_at ? {
        status: row.meta_status, note: null, priority: row.meta_priority,
        last_action_at: row.meta_last_action_at, resolved: row.meta_resolved,
        follow_up_at: row.meta_follow_up_at,
      } : null,
      similarityScore: digest.similarityScore,
      isAiMatch: false,
    } as any);
    digest.overallScore = score.overallScore;
  }));

  const alertCandidates = profitEligible
    .filter((s) => (s.digest.overallScore ?? 0) >= ALERT_MIN_SCORE)
    .map((s) => s.digest);

  // --- Follow-upy po splatnosti (obě reprezentace zvlášť, bez dvojího počítání) ---
  const isOverdue = (value: unknown): boolean => {
    const date = value instanceof Date ? value : new Date(String(value));
    return !Number.isNaN(date.getTime()) && date.getTime() < now.getTime();
  };
  const overdueCount = metaFollowups.filter(
    (row: any) => row.follow_up_state !== 'done' && isOverdue(row.follow_up_at),
  ).length;
  const overdueScheduleCount = scheduleFollowups.filter(
    (row: any) => isOverdue(row.scheduled_at),
  ).length;

  return {
    generatedAt: now.toISOString(),
    limit,
    ads: {
      total: offers + demands + other,
      offers,
      demands,
      other,
      bySource: [...bySourceMap.values()].sort((a, b) => b.total - a.total),
    },
    matches: {
      active: Number(matchCountRows[0]?.active || 0),
      total: Number(matchCountRows[0]?.total || 0),
    },
    topMatches: top.map((s) => s.digest),
    alertCandidates: alertCandidates.slice(0, limit),
    alertCandidatesCount: alertCandidates.length,
    alertThresholds: {
      minNetProfit: ALERT_MIN_NET_PROFIT,
      minScore: ALERT_MIN_SCORE,
      profitField: 'expectedNetProfit',
      scoreField: 'overallScore',
    },
    dealsPipeline: pipeline.map((item) => ({ state: item.state, count: item.count })),
    followUps: { overdueCount, overdueScheduleCount },
  };
};
