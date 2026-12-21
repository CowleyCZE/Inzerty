import type { Request, Response } from 'express';
import { getPriorityWeights, savePriorityWeights } from '../database.js';
import { clamp, parseJson, queryAll, queryOne, runQuery } from '../utils/index.js';

interface PriorityWeightsResponse {
  profit_weight: number;
  trust_weight: number;
  urgency_weight: number;
  market_weight: number;
  capacity_weight: number;
}

interface PrioritySettings {
  enabled: boolean;
  auto_sort_matches: boolean;
  highlight_top_priority: boolean;
  min_priority_score: number;
  notification_threshold: number;
  sort_order: 'sestupně' | 'vzestupně';
}

interface CapacityState {
  max_active_deals: number;
  current_active_deals: number;
  available_capacity: number;
  capacity_percentage: number;
  preferred_brands: string[];
  workload_status: 'volný' | 'vytížený' | 'plný';
}

interface MatchContext {
  matchKey: string;
  offer: {
    id: string;
    title: string;
    price: string | null;
    price_value: number | null;
    location: string | null;
    url: string;
  };
  demand: {
    id: string;
    title: string;
    price: string | null;
    price_value: number | null;
    location: string | null;
    url: string;
  };
  meta?: {
    status: string | null;
    note: string | null;
    priority: string | null;
    last_action_at: string | null;
    resolved: number | boolean | null;
    follow_up_at: string | null;
  } | null;
  similarityScore: number;
  isAiMatch: boolean;
}

interface PriorityScore {
  matchKey: string;
  overallScore: number;
  components: {
    profitScore: number;
    trustScore: number;
    urgencyScore: number;
    marketScore: number;
    capacityScore: number;
  };
  recommendation: 'prioritize' | 'normal' | 'skip';
  reasoning: string;
  calculatedAt: string;
}

export const getPriorityWeightsResponse = async (): Promise<PriorityWeightsResponse> => {
  const weights = (await getPriorityWeights()) || {
    profitability_weight: 0.3,
    trustworthiness_weight: 0.25,
    urgency_weight: 0.2,
    market_trend_weight: 0.15,
    capacity_weight: 0.1,
  };

  return {
    profit_weight: Math.round(weights.profitability_weight * 100),
    trust_weight: Math.round(weights.trustworthiness_weight * 100),
    urgency_weight: Math.round(weights.urgency_weight * 100),
    market_weight: Math.round(weights.market_trend_weight * 100),
    capacity_weight: Math.round(weights.capacity_weight * 100),
  };
};

export const savePrioritySettings = async (settings: PrioritySettings): Promise<void> => {
  await runQuery(
    `INSERT INTO priority_settings (id, enabled, auto_sort_matches, highlight_top_priority, min_priority_score, notification_threshold, sort_order, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ${usingPostgresTimestamp()})
     ON CONFLICT (id) DO UPDATE SET
       enabled = excluded.enabled,
       auto_sort_matches = excluded.auto_sort_matches,
       highlight_top_priority = excluded.highlight_top_priority,
       min_priority_score = excluded.min_priority_score,
       notification_threshold = excluded.notification_threshold,
       sort_order = excluded.sort_order,
       updated_at = excluded.updated_at`,
    [boolToInt(settings.enabled), boolToInt(settings.auto_sort_matches), boolToInt(settings.highlight_top_priority), settings.min_priority_score, settings.notification_threshold, settings.sort_order],
    `INSERT INTO priority_settings (id, enabled, auto_sort_matches, highlight_top_priority, min_priority_score, notification_threshold, sort_order, updated_at)
     VALUES (1, $1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       auto_sort_matches = EXCLUDED.auto_sort_matches,
       highlight_top_priority = EXCLUDED.highlight_top_priority,
       min_priority_score = EXCLUDED.min_priority_score,
       notification_threshold = EXCLUDED.notification_threshold,
       sort_order = EXCLUDED.sort_order,
       updated_at = NOW()`,
    [settings.enabled, settings.auto_sort_matches, settings.highlight_top_priority, settings.min_priority_score, settings.notification_threshold, settings.sort_order],
  );
};

const usingPostgresTimestamp = (): string => 'datetime(\'now\')';

const boolToInt = (value: boolean): number => (value ? 1 : 0);

export const getPrioritySettings = async (): Promise<PrioritySettings> => {
  const row = await queryOne<any>(
    `SELECT * FROM priority_settings WHERE id = 1`,
    [],
    `SELECT * FROM priority_settings WHERE id = 1`,
    [],
  );

  return {
    enabled: !!row?.enabled,
    auto_sort_matches: row?.auto_sort_matches !== 0,
    highlight_top_priority: row?.highlight_top_priority !== 0,
    min_priority_score: Number(row?.min_priority_score ?? 50),
    notification_threshold: Number(row?.notification_threshold ?? 80),
    sort_order: row?.sort_order === 'vzestupně' ? 'vzestupně' : 'sestupně',
  };
};

export const saveUserCapacity = async (capacity: CapacityState): Promise<void> => {
  await runQuery(
    `INSERT INTO user_capacity (id, max_deals, available_hours_per_week, preferred_brands, updated_at)
     VALUES (1, ?, ?, ?, ${usingPostgresTimestamp()})
     ON CONFLICT (id) DO UPDATE SET
       max_deals = excluded.max_deals,
       available_hours_per_week = excluded.available_hours_per_week,
       preferred_brands = excluded.preferred_brands,
       updated_at = excluded.updated_at`,
    [capacity.max_active_deals, 20, JSON.stringify(capacity.preferred_brands)],
    `INSERT INTO user_capacity (id, max_deals, available_hours_per_week, preferred_brands, updated_at)
     VALUES (1, $1, $2, $3, NOW())
     ON CONFLICT (id) DO UPDATE SET
       max_deals = EXCLUDED.max_deals,
       available_hours_per_week = EXCLUDED.available_hours_per_week,
       preferred_brands = EXCLUDED.preferred_brands,
       updated_at = NOW()`,
    [capacity.max_active_deals, 20, JSON.stringify(capacity.preferred_brands)],
  );
};

export const getUserCapacity = async (): Promise<CapacityState> => {
  const row = await queryOne<any>(
    `SELECT * FROM user_capacity WHERE id = 1`,
    [],
    `SELECT * FROM user_capacity WHERE id = 1`,
    [],
  );
  const maxActive = Number(row?.max_deals ?? 10);
  const currentActiveDeals = await getCurrentActiveDeals();
  const availableCapacity = Math.max(0, maxActive - currentActiveDeals);
  const capacityPercentage = maxActive > 0 ? (availableCapacity / maxActive) * 100 : 0;
  const preferredBrands = parseJson<string[]>(row?.preferred_brands, []);
  return {
    max_active_deals: maxActive,
    current_active_deals: currentActiveDeals,
    available_capacity: availableCapacity,
    capacity_percentage: capacityPercentage,
    preferred_brands: preferredBrands,
    workload_status: capacityPercentage >= 50 ? 'volný' : capacityPercentage >= 20 ? 'vytížený' : 'plný',
  };
};

const getCurrentActiveDeals = async (): Promise<number> => {
  const row = await queryOne<{ count: number }>(
    `SELECT COUNT(*) as count FROM deal_states WHERE state NOT IN ('completed', 'cancelled')`,
    [],
    `SELECT COUNT(*) as count FROM deal_states WHERE state NOT IN ('completed', 'cancelled')`,
    [],
  );
  return Number(row?.count || 0);
};

export const getPriorityAutomationSettings = async (): Promise<PrioritySettings> => getPrioritySettings();

const calculateBrandTrend = async (brand: string): Promise<{ demand: number; price: number; models: string[] }> => {
  const trendRow = await queryOne<any>(
    `SELECT
       AVG(price_change_percent) as avg_price_change,
       AVG(CASE
         WHEN demand_level = 'high' THEN 15
         WHEN demand_level = 'medium' THEN 5
         WHEN demand_level = 'low' THEN -10
         ELSE 0
       END) as avg_demand
     FROM market_trends
     WHERE brand = ?`,
    [brand],
    `SELECT
       AVG(price_change_percent) as avg_price_change,
       AVG(CASE
         WHEN demand_level = 'high' THEN 15
         WHEN demand_level = 'medium' THEN 5
         WHEN demand_level = 'low' THEN -10
         ELSE 0
       END) as avg_demand
     FROM market_trends
     WHERE brand = $1`,
    [brand],
  );
  const modelRows = await queryAll<{ model: string }>(
    `SELECT model FROM market_trends WHERE brand = ? ORDER BY calculated_at DESC LIMIT 3`,
    [brand],
    `SELECT model FROM market_trends WHERE brand = $1 ORDER BY calculated_at DESC LIMIT 3`,
    [brand],
  );
  return {
    demand: Number(trendRow?.avg_demand || 0),
    price: Number(trendRow?.avg_price_change || 0),
    models: modelRows.map((row) => row.model).filter(Boolean),
  };
};

export const getMarketTrends = async (): Promise<Array<{
  brand: string;
  trend: 'rostoucí' | 'klesající' | 'stabilní';
  demand_change_percentage: number;
  avg_price_change_percentage: number;
  popular_models: string[];
  last_updated: string;
}>> => {
  const rows = await queryAll<any>(
    `SELECT brand, model, avg_price, price_change_percent, demand_level, calculated_at
     FROM market_trends
     ORDER BY calculated_at DESC`,
    [],
    `SELECT brand, model, avg_price, price_change_percent, demand_level, calculated_at
     FROM market_trends
     ORDER BY calculated_at DESC`,
    [],
  );

  if (rows.length === 0) {
    const adRows = await queryAll<any>(
      `SELECT brand, model_ai, title, price_value, scraped_at FROM ads WHERE brand IS NOT NULL AND brand != '' ORDER BY scraped_at DESC LIMIT 100`,
      [],
      `SELECT brand, model_ai, title, price_value, scraped_at FROM ads WHERE brand IS NOT NULL AND brand != '' ORDER BY scraped_at DESC LIMIT 100`,
      [],
    );
    const grouped = new Map<string, any[]>();
    adRows.forEach((row) => {
      const list = grouped.get(row.brand) || [];
      list.push(row);
      grouped.set(row.brand, list);
    });

    return Array.from(grouped.entries()).slice(0, 6).map(([brand, items]) => ({
      brand,
      trend: 'stabilní' as const,
      demand_change_percentage: 0,
      avg_price_change_percentage: 0,
      popular_models: items.map((item) => item.model_ai || item.title).filter(Boolean).slice(0, 3),
      last_updated: items[0]?.scraped_at || new Date().toISOString(),
    }));
  }

  const grouped = new Map<string, any[]>();
  rows.forEach((row) => {
    const list = grouped.get(row.brand) || [];
    list.push(row);
    grouped.set(row.brand, list);
  });

  return Array.from(grouped.entries()).slice(0, 6).map(([brand, items]) => {
    const trendMetrics = items.reduce(
      (acc, item) => {
        acc.price += Number(item.price_change_percent || 0);
        acc.demand += Number(item.demand_level === 'high' ? 12 : item.demand_level === 'medium' ? 4 : item.demand_level === 'low' ? -8 : 0);
        return acc;
      },
      { price: 0, demand: 0 },
    );
    const avgPrice = items.length ? trendMetrics.price / items.length : 0;
    const avgDemand = items.length ? trendMetrics.demand / items.length : 0;
    return {
      brand,
      trend: avgPrice > 5 || avgDemand > 5 ? 'rostoucí' : avgPrice < -5 || avgDemand < -5 ? 'klesající' : 'stabilní',
      demand_change_percentage: Math.round(avgDemand),
      avg_price_change_percentage: Math.round(avgPrice),
      popular_models: items.map((item) => item.model).filter(Boolean).slice(0, 3),
      last_updated: items[0]?.calculated_at || new Date().toISOString(),
    };
  });
};

export const fetchMatchContexts = async (): Promise<MatchContext[]> => {
  return queryAll<any>(
    `SELECT
       m.offer_id,
       m.demand_id,
       m.similarity_score,
       m.is_ai_match,
       m.created_at as match_created_at,
       a1.title as offer_title,
       a1.price as offer_price,
       a1.price_value as offer_price_value,
       a1.location as offer_location,
       a1.url as offer_url,
       a2.title as demand_title,
       a2.price as demand_price,
       a2.price_value as demand_price_value,
       a2.location as demand_location,
       a2.url as demand_url,
       mm.match_key,
       mm.status,
       mm.note,
       mm.priority,
       mm.last_action_at,
       mm.resolved,
       mm.follow_up_at
     FROM matches m
     JOIN ads a1 ON a1.id = m.offer_id
     JOIN ads a2 ON a2.id = m.demand_id
     LEFT JOIN match_meta mm ON mm.match_key = (COALESCE(a1.url,a1.id) || '__' || COALESCE(a2.url,a2.id))
     ORDER BY m.created_at DESC`,
    [],
    `SELECT
       m.offer_id,
       m.demand_id,
       m.similarity_score,
       m.is_ai_match,
       m.created_at as match_created_at,
       a1.title as offer_title,
       a1.price as offer_price,
       a1.price_value as offer_price_value,
       a1.location as offer_location,
       a1.url as offer_url,
       a2.title as demand_title,
       a2.price as demand_price,
       a2.price_value as demand_price_value,
       a2.location as demand_location,
       a2.url as demand_url,
       mm.match_key,
       mm.status,
       mm.note,
       mm.priority,
       mm.last_action_at,
       mm.resolved,
       mm.follow_up_at
     FROM matches m
     JOIN ads a1 ON a1.id = m.offer_id
     JOIN ads a2 ON a2.id = m.demand_id
     LEFT JOIN match_meta mm ON mm.match_key = (COALESCE(a1.url,a1.id) || '__' || COALESCE(a2.url,a2.id))
     ORDER BY m.created_at DESC`,
    [],
  ).then((rows) =>
    rows.map((row) => ({
      matchKey: row.match_key || `${row.offer_url || row.offer_id}__${row.demand_url || row.demand_id}`,
      offer: {
        id: row.offer_id,
        title: row.offer_title,
        price: row.offer_price,
        price_value: row.offer_price_value,
        location: row.offer_location,
        url: row.offer_url,
      },
      demand: {
        id: row.demand_id,
        title: row.demand_title,
        price: row.demand_price,
        price_value: row.demand_price_value,
        location: row.demand_location,
        url: row.demand_url,
      },
      meta: row.match_key ? {
        status: row.status,
        note: row.note,
        priority: row.priority,
        last_action_at: row.last_action_at,
        resolved: row.resolved,
        follow_up_at: row.follow_up_at,
      } : null,
      similarityScore: Number(row.similarity_score || 0),
      isAiMatch: !!row.is_ai_match,
    })),
  );
};

const parsePrice = (value: string | number | null | undefined): number => {
  if (typeof value === 'number') return value;
  if (!value) return 0;
  const match = String(value).replace(/\s/g, '').match(/(\d+(?:[.,]\d+)?)/);
  return match ? Number(match[1].replace(',', '.')) : 0;
};

const getFraudPenalty = async (matchKey: string): Promise<number> => {
  const row = await queryOne<any>(
    `SELECT risk_score FROM fraud_analysis_history WHERE match_key = ? ORDER BY analyzed_at DESC LIMIT 1`,
    [matchKey],
    `SELECT risk_score FROM fraud_analysis_history WHERE match_key = $1 ORDER BY analyzed_at DESC LIMIT 1`,
    [matchKey],
  );
  return Number(row?.risk_score || 0);
};

const getMarketScoreForBrand = async (brand: string): Promise<number> => {
  const trend = await calculateBrandTrend(brand);
  return clamp(50 + trend.demand + trend.price, 0, 100);
};

export const getPriorityScore = async (match: MatchContext): Promise<PriorityScore> => {
  const weights = await getPriorityWeightsResponse();
  const capacity = await getUserCapacity();
  const offerPrice = parsePrice(match.offer.price_value ?? match.offer.price);
  const demandPrice = parsePrice(match.demand.price_value ?? match.demand.price);
  const profit = Math.max(0, demandPrice - offerPrice);
  const profitScore = clamp(Math.round((profit / Math.max(demandPrice, 1)) * 100), 0, 100);

  const fraudPenalty = await getFraudPenalty(match.matchKey);
  const trustScore = clamp(100 - fraudPenalty, 0, 100);

  const lastActionAt = match.meta?.last_action_at ? new Date(match.meta.last_action_at).getTime() : 0;
  const ageHours = lastActionAt ? Math.max(0, (Date.now() - lastActionAt) / (1000 * 60 * 60)) : 48;
  const urgencyScore = clamp(Math.round(100 - Math.min(90, ageHours * 4)), 0, 100);

  const marketScore = await getMarketScoreForBrand((match.offer.title || match.demand.title || '').split(' ')[0] || '');
  const capacityScore = clamp(Math.round(capacity.capacity_percentage), 0, 100);

  const overallScore = clamp(
    Math.round(
      (profitScore * weights.profit_weight +
        trustScore * weights.trust_weight +
        urgencyScore * weights.urgency_weight +
        marketScore * weights.market_weight +
        capacityScore * weights.capacity_weight) / 100,
    ),
    0,
    100,
  );

  const recommendation: PriorityScore['recommendation'] =
    overallScore >= 75 ? 'prioritize' : overallScore >= 45 ? 'normal' : 'skip';

  return {
    matchKey: match.matchKey,
    overallScore,
    components: {
      profitScore,
      trustScore,
      urgencyScore,
      marketScore,
      capacityScore,
    },
    recommendation,
    reasoning: `Profit ${profit} Kč, trust ${trustScore}/100, kapacita ${capacity.capacity_percentage.toFixed(0)}%`,
    calculatedAt: new Date().toISOString(),
  };
};

export const persistPriority = async (score: PriorityScore): Promise<void> => {
  const priorityValue = score.recommendation === 'prioritize' ? 'high' : score.recommendation === 'skip' ? 'low' : 'medium';
  await runQuery(
    `INSERT INTO match_meta (match_key, status, note, priority, last_action_at, resolved, follow_up_at, follow_up_state, checklist_json, updated_at)
     VALUES (?, 'new', '', ?, ?, 0, '', 'none', '{}', ${usingPostgresTimestamp()})
     ON CONFLICT (match_key) DO UPDATE SET
       priority = excluded.priority,
       updated_at = excluded.updated_at`,
    [score.matchKey, priorityValue, score.calculatedAt],
    `INSERT INTO match_meta (match_key, status, note, priority, last_action_at, resolved, follow_up_at, follow_up_state, checklist_json, updated_at)
     VALUES ($1, 'new', '', $2, $3, false, '', 'none', '{}', NOW())
     ON CONFLICT (match_key) DO UPDATE SET
       priority = EXCLUDED.priority,
       updated_at = NOW()`,
    [score.matchKey, priorityValue, score.calculatedAt],
  );
};

export const buildPriorityDashboard = async (): Promise<{ matches: Array<any>; stats: any }> => {
  const contexts = await fetchMatchContexts();
  const scored = await Promise.all(contexts.map(async (match) => {
    const score = await getPriorityScore(match);
    return {
      matchKey: match.matchKey,
      overallScore: score.overallScore,
      recommendation: score.recommendation,
      offer: { title: match.offer.title, price: match.offer.price || '' },
      demand: { title: match.demand.title, price: match.demand.price || '' },
      arbitrageScore: Math.max(0, parsePrice(match.demand.price_value ?? match.demand.price) - parsePrice(match.offer.price_value ?? match.offer.price)),
      calculatedAt: score.calculatedAt,
    };
  }));

  const stats = {
    totalMatches: scored.length,
    prioritizeCount: scored.filter((m) => m.recommendation === 'prioritize').length,
    normalCount: scored.filter((m) => m.recommendation === 'normal').length,
    skipCount: scored.filter((m) => m.recommendation === 'skip').length,
    avgScore: scored.length ? Math.round(scored.reduce((sum, item) => sum + item.overallScore, 0) / scored.length) : 0,
  };

  return { matches: scored, stats };
};

const savePriorityWeightsRoute = async (req: Request, res: Response): Promise<void> => {
  const payload = {
    profitability: Number(req.body?.profit_weight ?? req.body?.profitability ?? 30) / 100,
    trustworthiness: Number(req.body?.trust_weight ?? req.body?.trustworthiness ?? 25) / 100,
    urgency: Number(req.body?.urgency_weight ?? req.body?.urgency ?? 20) / 100,
    marketTrend: Number(req.body?.market_weight ?? req.body?.marketTrend ?? 15) / 100,
    capacity: Number(req.body?.capacity_weight ?? req.body?.capacity ?? 10) / 100,
  };
  await savePriorityWeights(payload);
  res.json({ success: true, weights: await getPriorityWeightsResponse() });
};

export const getWeights = async (_req: Request, res: Response): Promise<void> => {
  res.json({ weights: await getPriorityWeightsResponse() });
};

export const saveWeights = savePriorityWeightsRoute;

export const getUserCapacityHandler = async (_req: Request, res: Response): Promise<void> => {
  res.json({ capacity: await getUserCapacity() });
};

export const saveUserCapacityHandler = async (req: Request, res: Response): Promise<void> => {
  const current = await getUserCapacity();
  const capacity: CapacityState = {
    max_active_deals: Number(req.body?.max_active_deals ?? req.body?.max_deals ?? current.max_active_deals),
    current_active_deals: current.current_active_deals,
    available_capacity: current.available_capacity,
    capacity_percentage: current.capacity_percentage,
    preferred_brands: Array.isArray(req.body?.preferred_brands) ? req.body.preferred_brands : current.preferred_brands,
    workload_status: current.workload_status,
  };
  await saveUserCapacity(capacity);
  res.json({ success: true, capacity: await getUserCapacity() });
};

export const getAutoPrioritization = async (_req: Request, res: Response): Promise<void> => {
  res.json({ settings: await getPriorityAutomationSettings() });
};

export const saveAutoPrioritization = async (req: Request, res: Response): Promise<void> => {
  const current = await getPrioritySettings();
  const settings: PrioritySettings = {
    enabled: !!req.body?.enabled,
    auto_sort_matches: req.body?.auto_sort_matches ?? current.auto_sort_matches,
    highlight_top_priority: req.body?.highlight_top_priority ?? current.highlight_top_priority,
    min_priority_score: Number(req.body?.min_priority_score ?? current.min_priority_score),
    notification_threshold: Number(req.body?.notification_threshold ?? current.notification_threshold),
    sort_order: req.body?.sort_order === 'vzestupně' ? 'vzestupně' : 'sestupně',
  };
  await savePrioritySettings(settings);
  res.json({ success: true, settings });
};

export const marketTrends = async (_req: Request, res: Response): Promise<void> => {
  res.json({ trends: await getMarketTrends() });
};

export const historicalAccuracy = async (_req: Request, res: Response): Promise<void> => {
  const rows = await queryAll<any>(
    `SELECT * FROM deal_analytics WHERE closed_at IS NOT NULL ORDER BY closed_at DESC`,
    [],
    `SELECT * FROM deal_analytics WHERE closed_at IS NOT NULL ORDER BY closed_at DESC`,
    [],
  );

  if (rows.length < 5) {
    res.json({ accuracy: null });
    return;
  }

  const completed = rows.filter((row) => row.initial_profit != null && row.final_profit != null);
  const accurate = completed.filter((row) => {
    const initial = Number(row.initial_profit || 0);
    const final = Number(row.final_profit || 0);
    if (initial === 0) return false;
    return Math.abs(final - initial) <= Math.abs(initial) * 0.2;
  });

  const avgInitial = completed.length ? completed.reduce((sum, row) => sum + Number(row.initial_profit || 0), 0) / completed.length : 0;
  const avgFinal = completed.length ? completed.reduce((sum, row) => sum + Number(row.final_profit || 0), 0) / completed.length : 0;

  const last30 = completed.filter((row) => new Date(row.closed_at).getTime() >= Date.now() - 30 * 24 * 60 * 60 * 1000);
  const last30Acc = last30.length
    ? last30.filter((row) => {
        const initial = Number(row.initial_profit || 0);
        const final = Number(row.final_profit || 0);
        return initial > 0 && Math.abs(final - initial) <= Math.abs(initial) * 0.2;
      }).length / last30.length * 100
    : 0;

  const previous30 = completed.filter((row) => {
    const closedAt = new Date(row.closed_at).getTime();
    return closedAt < Date.now() - 30 * 24 * 60 * 60 * 1000 && closedAt >= Date.now() - 60 * 24 * 60 * 60 * 1000;
  });
  const previous30Acc = previous30.length
    ? previous30.filter((row) => {
        const initial = Number(row.initial_profit || 0);
        const final = Number(row.final_profit || 0);
        return initial > 0 && Math.abs(final - initial) <= Math.abs(initial) * 0.2;
      }).length / previous30.length * 100
    : last30Acc;

  res.json({
    accuracy: {
      total_predictions: completed.length,
      accurate_predictions: accurate.length,
      accuracy_percentage: completed.length ? (accurate.length / completed.length) * 100 : 0,
      avg_profit_predicted: avgInitial,
      avg_profit_actual: avgFinal,
      last_30_days_accuracy: last30Acc,
      prediction_trend: last30Acc >= previous30Acc + 5 ? 'zlepšující' : last30Acc <= previous30Acc - 5 ? 'zhoršující' : 'stabilní',
    },
  });
};

export const dashboard = async (_req: Request, res: Response): Promise<void> => {
  const { matches, stats } = await buildPriorityDashboard();
  res.json({ matches, stats });
};

export const getPriority = async (req: Request, res: Response): Promise<void> => {
  const matchKey = req.params.matchKey;
  const contexts = await fetchMatchContexts();
  const match = contexts.find((item) => item.matchKey === matchKey);
  if (!match) {
    res.status(404).json({ message: 'Match not found' });
    return;
  }
  const score = await getPriorityScore(match);
  res.json({ score });
};

export const calculatePriority = async (req: Request, res: Response): Promise<void> => {
  const matchKey = String(req.body?.matchKey || '');
  const inputMatch = req.body?.match;
  if (!matchKey) {
    res.status(400).json({ message: 'matchKey is required' });
    return;
  }

  const existing = await fetchMatchContexts();
  const match = existing.find((item) => item.matchKey === matchKey);
  const resolvedMatch: MatchContext = match || {
    matchKey,
    offer: {
      id: inputMatch?.offer?.id || '',
      title: inputMatch?.offer?.title || '',
      price: inputMatch?.offer?.price || '0',
      price_value: parsePrice(inputMatch?.offer?.price || 0),
      location: inputMatch?.offer?.location || null,
      url: inputMatch?.offer?.url || '',
    },
    demand: {
      id: inputMatch?.demand?.id || '',
      title: inputMatch?.demand?.title || '',
      price: inputMatch?.demand?.price || '0',
      price_value: parsePrice(inputMatch?.demand?.price || 0),
      location: inputMatch?.demand?.location || null,
      url: inputMatch?.demand?.url || '',
    },
    meta: null,
    similarityScore: Number(inputMatch?.similarityScore || 0),
    isAiMatch: false,
  };

  const score = await getPriorityScore(resolvedMatch);
  await persistPriority(score);
  res.json({ score });
};

export const recalculateAllPriorities = async (): Promise<{ updated: number }> => {
  const { matches } = await buildPriorityDashboard();
  for (const match of matches) {
    await persistPriority({
      matchKey: match.matchKey,
      overallScore: match.overallScore,
      components: {
        profitScore: 0,
        trustScore: 0,
        urgencyScore: 0,
        marketScore: 0,
        capacityScore: 0,
      },
      recommendation: match.recommendation,
      reasoning: '',
      calculatedAt: new Date().toISOString(),
    });
  }
  return { updated: matches.length };
};

export const recalculateAll = async (_req: Request, res: Response): Promise<void> => {
  const { updated } = await recalculateAllPriorities();
  res.json({ success: true, updated });
};

