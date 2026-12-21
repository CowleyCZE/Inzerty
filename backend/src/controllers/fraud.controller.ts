import type { Request, Response } from 'express';
import {
  addToWatchlist,
  getConversationHistory,
  getConversationStats,
  getFraudAnalysisHistory,
  getFraudAnalysisStats,
  getFraudFlags,
  getFraudThresholds,
  getNegotiationHistoryLegacy,
  getWatchlist,
  resolveFraudFlag,
  saveFraudAnalysis,
  saveFraudFlag,
  saveFraudThresholds,
  removeFromWatchlist,
} from '../database.js';
import { badRequest, finiteNumber } from '../utils/validation.js';
import { clamp, parseJson, queryAll, queryOne, runQuery } from '../utils/index.js';

interface FraudFlag {
  type: string;
  severity: 'low' | 'medium' | 'high';
  description: string;
  evidence: string;
}

interface FraudAnalysis {
  matchKey: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  riskScore: number;
  flags: FraudFlag[];
  recommendation: string;
  analyzedAt: string;
}

interface FraudContext {
  conversationHistory?: Array<{ message: string; sender: string; sent_at: string }>;
  conversationStats?: { totalMessages: number; userMessages: number; counterpartMessages: number; aiGeneratedMessages: number; lastMessageAt: string | null };
  negotiationHistory?: Array<{ status: string; counter_price: number | null; final_price: number | null; created_at: string }>;
  sellerReputation?: {
    seller_identifier?: string;
    fraud_flags_count?: number;
    reputation_score?: number;
    total_transactions?: number;
    failed_transactions?: number;
    avg_response_time_hours?: number;
  } | null;
}

export const defaultFraudThresholds = {
  low_risk_max: 24,
  medium_risk_max: 49,
  high_risk_max: 79,
  critical_risk_min: 80,
  auto_watchlist_threshold: 80,
  enabled: true,
};

const extractPrice = (value: string | number | null | undefined): number => {
  if (typeof value === 'number') return value;
  if (!value) return 0;
  const match = String(value).replace(/\s/g, '').match(/(\d+(?:[.,]\d+)?)/);
  return match ? Number(match[1].replace(',', '.')) : 0;
};

const parseSellerIdentifier = (match: any): string => {
  const sellerInfo = parseJson<any>(match?.offer?.seller_info || match?.demand?.seller_info || null, null);
  return sellerInfo?.phone || sellerInfo?.email || sellerInfo?.name || match?.offer?.url || match?.demand?.url || 'unknown';
};

const riskLevelFromScore = (score: number, thresholds = defaultFraudThresholds): FraudAnalysis['riskLevel'] => {
  if (score >= thresholds.critical_risk_min) return 'critical';
  if (score >= thresholds.high_risk_max) return 'high';
  if (score >= thresholds.medium_risk_max) return 'medium';
  return 'low';
};

const analyzeMatch = async (matchKey: string, match: any, context: FraudContext = {}): Promise<FraudAnalysis> => {
  const thresholds = (await getFraudThresholds()) || defaultFraudThresholds;
  const offerPrice = extractPrice(match?.offer?.price_value ?? match?.offer?.price);
  const demandPrice = extractPrice(match?.demand?.price_value ?? match?.demand?.price);
  const spread = Math.max(0, demandPrice - offerPrice);
  const spreadRatio = demandPrice > 0 ? spread / demandPrice : 0;

  const flags: FraudFlag[] = [];
  let riskScore = 0;

  if (demandPrice > 0 && offerPrice > 0 && offerPrice < demandPrice * 0.45) {
    riskScore += 24;
    flags.push({
      type: 'too_good_to_be_true',
      severity: 'high',
      description: 'Cena je výrazně pod očekávaným rozpětím trhu.',
      evidence: `${offerPrice} vs ${demandPrice}`,
    });
  }

  if (spreadRatio > 0.5) {
    riskScore += 15;
    flags.push({
      type: 'large_spread',
      severity: 'medium',
      description: 'Obchod má neobvykle velký spread mezi nákupem a prodejem.',
      evidence: `${Math.round(spreadRatio * 100)}% spread`,
    });
  }

  const suspiciousWords = [
    { word: 'ihned', type: 'pressure', severity: 'medium' as const, weight: 12 },
    { word: 'dnes', type: 'pressure', severity: 'low' as const, weight: 6 },
    { word: 'záloha', type: 'prepayment', severity: 'high' as const, weight: 18 },
    { word: 'předem', type: 'prepayment', severity: 'high' as const, weight: 18 },
    { word: 'kurýr', type: 'shipping', severity: 'medium' as const, weight: 10 },
    { word: 'whatsapp', type: 'off_platform', severity: 'medium' as const, weight: 10 },
  ];

  const text = `${match?.offer?.title || ''} ${match?.offer?.description || ''} ${match?.demand?.title || ''}`.toLowerCase();
  suspiciousWords.forEach((item) => {
    if (text.includes(item.word)) {
      riskScore += item.weight;
      flags.push({
        type: item.type,
        severity: item.severity,
        description: `Detekováno podezřelé slovo "${item.word}".`,
        evidence: item.word,
      });
    }
  });

  if (!match?.offer?.description || String(match.offer.description).trim().length < 20) {
    riskScore += 8;
    flags.push({
      type: 'missing_details',
      severity: 'medium',
      description: 'Nabídka obsahuje málo detailů.',
      evidence: 'short description',
    });
  }

  if (!match?.offer?.location || !match?.demand?.location) {
    riskScore += 5;
    flags.push({
      type: 'missing_location',
      severity: 'low',
      description: 'Chybí poloha u jednoho z inzerátů.',
      evidence: 'missing location',
    });
  }

  if (String(match?.offer?.url || '').includes('facebook') || String(match?.offer?.url || '').includes('marketplace')) {
    riskScore += 10;
    flags.push({
      type: 'off_platform_listing',
      severity: 'medium',
      description: 'Inzerát pochází z platformy s vyšším rizikem podvodu.',
      evidence: match?.offer?.url || '',
    });
  }

  const conversationHistory = context.conversationHistory || [];
  const conversationStats = context.conversationStats || { totalMessages: 0, userMessages: 0, counterpartMessages: 0, aiGeneratedMessages: 0, lastMessageAt: null };
  if (conversationStats.totalMessages > 0) {
    const suspiciousConversation = conversationHistory.filter((message) => /(záloha|předem|whatsapp|telegram|kurýr|dnes|ihned)/i.test(message.message));
    if (suspiciousConversation.length > 0) {
      riskScore += Math.min(16, suspiciousConversation.length * 4);
      flags.push({
        type: 'conversation_signals',
        severity: suspiciousConversation.length >= 3 ? 'high' : 'medium',
        description: 'Konverzace obsahuje rizikové signály nebo tlak na rychlé uzavření.',
        evidence: suspiciousConversation.slice(0, 3).map((item) => item.message).join(' | '),
      });
    }

    if (conversationStats.counterpartMessages === 0 && conversationStats.userMessages > 2) {
      riskScore += 8;
      flags.push({
        type: 'one_sided_conversation',
        severity: 'medium',
        description: 'Konverzace je jednostranná a druhá strana nereaguje.',
        evidence: `${conversationStats.userMessages} user messages / 0 counterpart`,
      });
    }
  }

  const sellerReputation = context.sellerReputation || null;
  if (sellerReputation) {
    const reputationScore = Number(sellerReputation.reputation_score ?? 50);
    const fraudFlagsCount = Number(sellerReputation.fraud_flags_count ?? 0);
    if (reputationScore < 40) {
      riskScore += 12;
      flags.push({
        type: 'poor_reputation',
        severity: 'medium',
        description: 'Prodejce má nízkou reputaci.',
        evidence: `reputation=${reputationScore}`,
      });
    }
    if (fraudFlagsCount > 0) {
      riskScore += Math.min(20, fraudFlagsCount * 6);
      flags.push({
        type: 'historical_flags',
        severity: fraudFlagsCount >= 3 ? 'high' : 'medium',
        description: 'Prodejce má historii fraud flagů.',
        evidence: `${fraudFlagsCount} flagů`,
      });
    }
  }

  const negotiationHistory = context.negotiationHistory || [];
  if (negotiationHistory.length > 0) {
    const cancelled = negotiationHistory.filter((row) => row.status === 'cancelled').length;
    const rejected = negotiationHistory.filter((row) => row.status === 'rejected').length;
    if (cancelled + rejected >= 3) {
      riskScore += 10;
      flags.push({
        type: 'negotiation_history',
        severity: 'medium',
        description: 'Předchozí vyjednávání často končila odmítnutím nebo zrušením.',
        evidence: `${cancelled} cancelled, ${rejected} rejected`,
      });
    }
  }

  if (match?.arbitrageScore && Number(match.arbitrageScore) > 15000) {
    riskScore += 8;
    flags.push({
      type: 'high_margin',
      severity: 'low',
      description: 'Obchod má neobvykle vysokou marži.',
      evidence: `${match.arbitrageScore} Kč`,
    });
  }

  riskScore = clamp(riskScore, 0, 100);
  const riskLevel = riskLevelFromScore(riskScore, thresholds as any);
  const recommendation =
    riskLevel === 'critical' || riskLevel === 'high'
      ? 'Doporučeno zastavit nebo manuálně ověřit obchod.'
      : riskLevel === 'medium'
        ? 'Zkontrolovat ručně před pokračováním.'
        : 'Riziko je nízké.';

  return {
    matchKey,
    riskLevel,
    riskScore,
    flags,
    recommendation,
    analyzedAt: new Date().toISOString(),
  };
};

const loadAnalysisRow = async (matchKey: string): Promise<any> => {
  return queryOne<any>(
    `SELECT
       mm.match_key,
       a1.url as offer_url,
       a1.title as offer_title,
       a1.description as offer_description,
       a1.location as offer_location,
       a1.price as offer_price,
       a1.price_value as offer_price_value,
       a2.url as demand_url,
       a2.title as demand_title,
       a2.location as demand_location,
       a2.price as demand_price,
       a2.price_value as demand_price_value,
       (CAST(COALESCE(a2.price_value, 0) AS REAL) - CAST(COALESCE(a1.price_value, 0) AS REAL)) as arbitrage_score
     FROM match_meta mm
     LEFT JOIN matches m ON EXISTS (SELECT 1 FROM ads x1 JOIN ads x2 ON x2.id = m.demand_id WHERE x1.id = m.offer_id AND ((COALESCE(x1.url,x1.id) || '__' || COALESCE(x2.url,x2.id)) = mm.match_key OR (m.offer_id || '__' || m.demand_id) = mm.match_key))
     LEFT JOIN ads a1 ON a1.id = m.offer_id
     LEFT JOIN ads a2 ON a2.id = m.demand_id
     WHERE mm.match_key = ?`,
    [matchKey],
    `SELECT
       mm.match_key,
       a1.url as offer_url,
       a1.title as offer_title,
       a1.description as offer_description,
       a1.location as offer_location,
       a1.price as offer_price,
       a1.price_value as offer_price_value,
       a2.url as demand_url,
       a2.title as demand_title,
       a2.location as demand_location,
       a2.price as demand_price,
       a2.price_value as demand_price_value,
       (CAST(COALESCE(a2.price_value, 0) AS REAL) - CAST(COALESCE(a1.price_value, 0) AS REAL)) as arbitrage_score
     FROM match_meta mm
     LEFT JOIN matches m ON EXISTS (SELECT 1 FROM ads x1 JOIN ads x2 ON x2.id = m.demand_id WHERE x1.id = m.offer_id AND ((COALESCE(x1.url,x1.id) || '__' || COALESCE(x2.url,x2.id)) = mm.match_key OR (m.offer_id || '__' || m.demand_id) = mm.match_key))
     LEFT JOIN ads a1 ON a1.id = m.offer_id
     LEFT JOIN ads a2 ON a2.id = m.demand_id
     WHERE mm.match_key = $1`,
    [matchKey],
  );
};

export const getFraudReport = async (): Promise<any> => {
  const stats = await getFraudAnalysisStats();
  const flags = await getFraudFlags(undefined, false);
  const watchlist = await getWatchlist(false);
  const topTypes = new Map<string, number>();
  for (const row of flags) {
    const parsed = parseJson<FraudFlag[]>(row.flags, []);
    parsed.forEach((flag) => {
      topTypes.set(flag.type, (topTypes.get(flag.type) || 0) + 1);
    });
  }

  return {
    report: {
      totalAnalyzed: stats.total,
      lowRisk: stats.low,
      mediumRisk: stats.medium,
      highRisk: stats.high,
      criticalRisk: stats.critical,
      watchlistCount: watchlist.length,
      topFraudTypes: Array.from(topTypes.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([type, count]) => ({ type, count })),
    },
  };
};

export const getSellerReputation = async (sellerIdentifier: string): Promise<any> => {
  const row = await queryOne<any>(
    `SELECT * FROM seller_reputation WHERE seller_identifier = ?`,
    [sellerIdentifier],
    `SELECT * FROM seller_reputation WHERE seller_identifier = $1`,
    [sellerIdentifier],
  );

  if (row) return row;

  const fraudCount = await queryOne<{ count: number }>(
    `SELECT COUNT(*) as count FROM seller_watchlist WHERE seller_identifier = ?`,
    [sellerIdentifier],
    `SELECT COUNT(*) as count FROM seller_watchlist WHERE seller_identifier = $1`,
    [sellerIdentifier],
  );
  return {
    seller_identifier: sellerIdentifier,
    total_transactions: 0,
    successful_transactions: 0,
    failed_transactions: 0,
    avg_response_time_hours: 0,
    fraud_flags_count: Number(fraudCount?.count || 0),
    reputation_score: Math.max(0, 50 - Number(fraudCount?.count || 0) * 15),
    last_transaction_at: null,
  };
};

const loadFraudContext = async (matchKey: string, match: any): Promise<FraudContext> => {
  const sellerIdentifier = parseSellerIdentifier(match);
  const [conversationHistory, negotiationHistory] = await Promise.all([
    getConversationHistory(matchKey).catch(() => []),
    getNegotiationHistoryLegacy(matchKey).catch(() => []),
  ]);

  const conversationStats = await getConversationStats(matchKey).catch(() => ({
    totalMessages: 0,
    userMessages: 0,
    counterpartMessages: 0,
    aiGeneratedMessages: 0,
    lastMessageAt: null,
  }));

  const reputation = await getSellerReputation(sellerIdentifier).catch(() => null);

  return {
    conversationHistory,
    conversationStats,
    negotiationHistory,
    sellerReputation: reputation,
  };
};

/** Analýza podvodu pro MCP/REST: s match payloadem (plná) nebo jen podle matchKey z DB. Ukládá analýzu, flag a případně watchlist. */
export const analyzeFraudForMatch = async (matchKey: string, match?: any): Promise<any | null> => {
  const payload = match ?? await loadAnalysisRow(matchKey);
  if (!payload) return null;
  const analysis = await analyzeMatch(matchKey, payload, await loadFraudContext(matchKey, payload));
  const offerUrl = payload?.offer?.url || payload?.offer_url || '';
  const demandUrl = payload?.demand?.url || payload?.demand_url || '';
  await saveFraudAnalysis(matchKey, offerUrl, demandUrl, analysis.riskLevel, analysis.riskScore, analysis.flags, analysis.recommendation);
  if (match && analysis.riskScore >= 50) {
    await saveFraudFlag({
      adUrl: offerUrl || demandUrl,
      adTitle: payload?.offer?.title || payload?.demand?.title || matchKey,
      riskLevel: analysis.riskLevel,
      riskScore: analysis.riskScore,
      flags: analysis.flags,
    });
  }
  if (match && analysis.riskLevel === 'critical') {
    await addToWatchlist({
      sellerIdentifier: parseSellerIdentifier(payload),
      reason: 'Critical fraud analysis',
      riskScore: analysis.riskScore,
      notes: analysis.recommendation,
    });
  }
  return analysis;
};

export const analyzeFull = async (req: Request, res: Response): Promise<void> => {
  const matchKey = String(req.body?.matchKey || '');
  const match = req.body?.match;
  if (!matchKey || !match) {
    res.status(400).json({ message: 'matchKey and match are required' });
    return;
  }

  const analysis = await analyzeMatch(matchKey, match, await loadFraudContext(matchKey, match));
  const offerUrl = match?.offer?.url || '';
  const demandUrl = match?.demand?.url || '';

  await saveFraudAnalysis(matchKey, offerUrl, demandUrl, analysis.riskLevel, analysis.riskScore, analysis.flags, analysis.recommendation);

  if (analysis.riskScore >= 50) {
    await saveFraudFlag({
      adUrl: offerUrl || demandUrl,
      adTitle: match?.offer?.title || match?.demand?.title || matchKey,
      riskLevel: analysis.riskLevel,
      riskScore: analysis.riskScore,
      flags: analysis.flags,
    });
  }

  if (analysis.riskLevel === 'critical') {
    await addToWatchlist({
      sellerIdentifier: parseSellerIdentifier(match),
      reason: 'Critical fraud analysis',
      riskScore: analysis.riskScore,
      notes: analysis.recommendation,
    });
  }

  res.json({ analysis });
};

export const analyze = async (req: Request, res: Response): Promise<void> => {
  const matchKey = req.params.matchKey;
  const row = await loadAnalysisRow(matchKey);
  if (!row) {
    res.status(404).json({ message: 'Match not found' });
    return;
  }
  const analysis = await analyzeMatch(matchKey, row, await loadFraudContext(matchKey, row));
  await saveFraudAnalysis(matchKey, row.offer_url || '', row.demand_url || '', analysis.riskLevel, analysis.riskScore, analysis.flags, analysis.recommendation);
  res.json({ analysis });
};

export const flags = async (_req: Request, res: Response): Promise<void> => {
  const rows = await getFraudFlags(undefined, false);
  const parsed = rows.map((row) => ({
    ...row,
    flags: parseJson<FraudFlag[]>(row.flags, []),
  }));
  res.json({ flags: parsed });
};

export const resolve = async (req: Request, res: Response): Promise<void> => {
  await resolveFraudFlag(Number(req.params.fraudId));
  res.json({ success: true });
};

export const report = async (_req: Request, res: Response): Promise<void> => {
  res.json(await getFraudReport());
};

export const history = async (req: Request, res: Response): Promise<void> => {
  const matchKey = typeof req.params.matchKey === 'string' ? req.params.matchKey : undefined;
  const rows = await getFraudAnalysisHistory(matchKey);
  res.json({ history: rows.map((row) => ({ ...row, flags: parseJson<FraudFlag[]>(row.flags, []) })) });
};

export const thresholds = async (_req: Request, res: Response): Promise<void> => {
  res.json({ thresholds: (await getFraudThresholds()) || defaultFraudThresholds });
};

export const saveThresholdsRoute = async (req: Request, res: Response): Promise<void> => {
  const thresholds = {
    lowRiskMax: Number(req.body?.low_risk_max ?? req.body?.lowRiskMax ?? 24),
    mediumRiskMax: Number(req.body?.medium_risk_max ?? req.body?.mediumRiskMax ?? 49),
    highRiskMax: Number(req.body?.high_risk_max ?? req.body?.highRiskMax ?? 79),
    criticalRiskMin: Number(req.body?.critical_risk_min ?? req.body?.criticalRiskMin ?? 80),
    autoWatchlistThreshold: Number(req.body?.auto_watchlist_threshold ?? req.body?.autoWatchlistThreshold ?? 80),
    enabled: !!(req.body?.enabled ?? true),
  };
  await saveFraudThresholds(thresholds);
  res.json({ success: true, thresholds: (await getFraudThresholds()) || defaultFraudThresholds });
};

export const sellerReputation = async (req: Request, res: Response): Promise<void> => {
  res.json({ reputation: await getSellerReputation(req.params.sellerId) });
};

export const watchlistList = async (req: Request, res: Response): Promise<void> => {
  const activeOnly = req.query.activeOnly !== 'false';
  res.json({ success: true, watchlist: await getWatchlist(activeOnly) });
};

export const watchlistAdd = async (req: Request, res: Response): Promise<void> => {
  const sellerIdentifier = String(req.body?.sellerIdentifier || req.body?.sellerId || '').trim();
  const reason = String(req.body?.reason || '').trim();
  const riskScore = finiteNumber(req.body?.riskScore ?? 80);
  if (!sellerIdentifier || !reason || riskScore === null || riskScore < 0 || riskScore > 100) {
    badRequest(res, 'sellerIdentifier, reason a riskScore 0–100 jsou povinné.');
    return;
  }
  await addToWatchlist({ sellerIdentifier, reason, riskScore, expiresAt: req.body?.expiresAt, notes: req.body?.notes });
  res.status(201).json({ success: true, watchlist: await getWatchlist(false) });
};

export const watchlistRemove = async (req: Request, res: Response): Promise<void> => {
  await removeFromWatchlist(decodeURIComponent(String(req.params.sellerId)));
  res.json({ success: true });
};
