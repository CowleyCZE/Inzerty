import type { Request, Response } from 'express';
import {
  getNegotiationHistoryLegacy as getNegotiationHistory,
  getNegotiationStats,
  getConversationStats,
  getNegotiationPatterns,
  updatePatternUsage,
  saveNegotiation,
} from '../database.js';
import { queryAll, queryOne, runQuery, clamp } from '../utils/index.js';

interface NegotiationSettings {
  enabled: boolean;
  minProfit: number;
  maxDiscountPercent: number;
  autoAcceptThreshold: number;
  maxAutoNegotiations: number;
  requireManualFinal: boolean;
}

const defaultSettings: NegotiationSettings = {
  enabled: false,
  minProfit: 1000,
  maxDiscountPercent: 30,
  autoAcceptThreshold: 5000,
  maxAutoNegotiations: 3,
  requireManualFinal: true,
};

export const loadNegotiationSettings = async (): Promise<NegotiationSettings> => {
  const row = await queryOne<any>(
    `SELECT * FROM negotiation_settings WHERE id = 1`,
    [],
    `SELECT * FROM negotiation_settings WHERE id = 1`,
    [],
  );
  if (!row) return defaultSettings;
  return {
    enabled: !!row.enabled,
    minProfit: Number(row.min_profit ?? defaultSettings.minProfit),
    maxDiscountPercent: Number(row.max_discount_percent ?? defaultSettings.maxDiscountPercent),
    autoAcceptThreshold: Number(row.auto_accept_threshold ?? defaultSettings.autoAcceptThreshold),
    maxAutoNegotiations: Number(row.max_auto_negotiations ?? defaultSettings.maxAutoNegotiations),
    requireManualFinal: !!row.require_manual_final,
  };
};

export const saveNegotiationSettings = async (settings: NegotiationSettings): Promise<void> => {
  await runQuery(
    `INSERT INTO negotiation_settings (id, enabled, min_profit, max_discount_percent, auto_accept_threshold, max_auto_negotiations, require_manual_final, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ${usingPostgresTimestamp()})
     ON CONFLICT (id) DO UPDATE SET
       enabled = excluded.enabled,
       min_profit = excluded.min_profit,
       max_discount_percent = excluded.max_discount_percent,
       auto_accept_threshold = excluded.auto_accept_threshold,
       max_auto_negotiations = excluded.max_auto_negotiations,
       require_manual_final = excluded.require_manual_final,
       updated_at = excluded.updated_at`,
    [boolToInt(settings.enabled), settings.minProfit, settings.maxDiscountPercent, settings.autoAcceptThreshold, settings.maxAutoNegotiations, boolToInt(settings.requireManualFinal)],
    `INSERT INTO negotiation_settings (id, enabled, min_profit, max_discount_percent, auto_accept_threshold, max_auto_negotiations, require_manual_final, updated_at)
     VALUES (1, $1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       min_profit = EXCLUDED.min_profit,
       max_discount_percent = EXCLUDED.max_discount_percent,
       auto_accept_threshold = EXCLUDED.auto_accept_threshold,
       max_auto_negotiations = EXCLUDED.max_auto_negotiations,
       require_manual_final = EXCLUDED.require_manual_final,
       updated_at = NOW()`,
    [settings.enabled, settings.minProfit, settings.maxDiscountPercent, settings.autoAcceptThreshold, settings.maxAutoNegotiations, settings.requireManualFinal],
  );
};

const usingPostgresTimestamp = (): string => 'datetime(\'now\')';
const boolToInt = (value: boolean): number => (value ? 1 : 0);

const extractPrice = (value: string | number | null | undefined): number => {
  if (typeof value === 'number') return value;
  if (!value) return 0;
  const match = String(value).replace(/\s/g, '').match(/(\d+(?:[.,]\d+)?)/);
  return match ? Number(match[1].replace(',', '.')) : 0;
};

export const analyzeNegotiationMessage = (message: string): {
  contains_counter_offer: boolean;
  extracted_price?: number;
  sentiment: 'positive' | 'neutral' | 'negative';
  urgency: 'low' | 'medium' | 'high';
} => {
  const lower = message.toLowerCase();
  const priceMatch = lower.match(/(\d[\d\s.,]*)\s*k[čc]?/i);
  const extracted_price = priceMatch ? extractPrice(priceMatch[1]) : undefined;
  const contains_counter_offer = /\b(counter|protinabíd|nabízím|za\s+\d)/i.test(lower);
  const sentiment = /(díky|super|domluveno|ok|souhlasím)/i.test(lower)
    ? 'positive'
    : /(nechci|nesouhlas|špatn|přehnan)/i.test(lower)
      ? 'negative'
      : 'neutral';
  const urgency = /(ihned|dnes|rychle|co nejdřív|urgent)/i.test(lower)
    ? 'high'
    : /(brzy|zítra|příští)/i.test(lower)
      ? 'medium'
      : 'low';
  return { contains_counter_offer, extracted_price, sentiment, urgency };
};

export const saveNegotiationHistory = async (matchKey: string, action: string, counterPrice: number | undefined, message: string, aiSuggested: boolean): Promise<void> => {
  await saveNegotiation({
    matchKey,
    offerPrice: undefined,
    counterPrice,
    finalPrice: action === 'accept' ? counterPrice : undefined,
    status: action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : action === 'cancelled' ? 'cancelled' : 'pending',
    aiSuggested,
  });
};

export const decideNegotiationCounter = async (
  currentOffer: number,
  counterPrice: number,
  demandPrice: number,
  minProfit: number,
  context?: {
    negotiationCount?: number;
    conversationStats?: { totalMessages: number; userMessages: number; counterpartMessages: number; aiGeneratedMessages: number; lastMessageAt: string | null };
    avgPatternSuccess?: number;
  },
): Promise<{ action: 'accept' | 'reject' | 'counter'; counterPrice?: number; message: string }> => {
  const maxAcceptable = Math.max(currentOffer, demandPrice - minProfit);
  const negotiationCount = Number(context?.negotiationCount || 0);
  const conversationPressure = Number(context?.conversationStats?.counterpartMessages || 0) > 0 ? 0.95 : 1;
  const patternBias = Number(context?.avgPatternSuccess || 0) > 70 ? 0.92 : 1;
  const negotiatedThreshold = Math.round(maxAcceptable * conversationPressure * patternBias);

  if (counterPrice <= negotiatedThreshold) {
    return {
      action: 'accept',
      counterPrice,
      message: `Counter-offer ${counterPrice} Kč je v limitu. Doporučeno přijmout${negotiationCount > 0 ? ` po ${negotiationCount} kolech` : ''}.`,
    };
  }

  if (counterPrice > demandPrice) {
    return {
      action: 'reject',
      message: 'Counter-offer je vyšší než poptávková cena. Doporučeno odmítnout.',
    };
  }

  const newCounter = Math.round(Math.max(currentOffer, (currentOffer + counterPrice) / 2));
  return {
    action: 'counter',
    counterPrice: Math.min(newCounter, maxAcceptable),
    message: `Navržená proti-nabídka ${Math.min(newCounter, maxAcceptable)} Kč${negotiationCount > 0 ? ` s ohledem na ${negotiationCount} předchozích pokusů` : ''}.`,
  };
};

export const getNegotiationContext = async (matchKey: string): Promise<{
  negotiationCount: number;
  conversationStats: { totalMessages: number; userMessages: number; counterpartMessages: number; aiGeneratedMessages: number; lastMessageAt: string | null };
  avgPatternSuccess: number;
}> => {
  const [history, conversationStats, patterns] = await Promise.all([
    getNegotiationHistory(matchKey).catch(() => []),
    getConversationStats(matchKey).catch(() => ({
      totalMessages: 0,
      userMessages: 0,
      counterpartMessages: 0,
      aiGeneratedMessages: 0,
      lastMessageAt: null,
    })),
    getNegotiationPatterns().catch(() => []),
  ]);

  const avgPatternSuccess = patterns.length
    ? patterns.reduce((sum, row) => sum + Number(row.success_rate || 0), 0) / patterns.length
    : 0;

  return {
    negotiationCount: history.length,
    conversationStats,
    avgPatternSuccess,
  };
};

export const getSettings = async (_req: Request, res: Response): Promise<void> => {
  res.json({ settings: await loadNegotiationSettings() });
};

export const saveSettingsRoute = async (req: Request, res: Response): Promise<void> => {
  const settings: NegotiationSettings = {
    enabled: !!req.body?.enabled,
    minProfit: Number(req.body?.minProfit ?? defaultSettings.minProfit),
    maxDiscountPercent: Number(req.body?.maxDiscountPercent ?? defaultSettings.maxDiscountPercent),
    autoAcceptThreshold: Number(req.body?.autoAcceptThreshold ?? defaultSettings.autoAcceptThreshold),
    maxAutoNegotiations: Number(req.body?.maxAutoNegotiations ?? defaultSettings.maxAutoNegotiations),
    requireManualFinal: req.body?.requireManualFinal !== false,
  };
  await saveNegotiationSettings(settings);
  res.json({ success: true, message: 'Settings saved', settings });
};

export const getStats = async (_req: Request, res: Response): Promise<void> => {
  res.json({ success: true, stats: await getNegotiationStats() });
};

export const calculateNegotiation = async (input: { offerPrice: number; demandPrice: number; minProfit?: number; marketAverage?: number; urgency?: string; daysOnMarket?: number }) => {
  const offerPrice = Number(input.offerPrice || 0);
  const demandPrice = Number(input.demandPrice || 0);
  const minProfit = Number(input.minProfit || (await loadNegotiationSettings()).minProfit);
  const marketAverage = Number(input.marketAverage || (offerPrice + demandPrice) / 2);
  const urgency = String(input.urgency || 'medium');
  const daysOnMarket = Number(input.daysOnMarket || 0);
  const spread = Math.max(0, demandPrice - offerPrice);
  const maxAcceptable = Math.max(offerPrice, demandPrice - minProfit);
  const urgencyFactor = urgency === 'high' ? 0.75 : urgency === 'medium' ? 0.6 : 0.45;
  const marketBias = marketAverage > 0 ? clamp((demandPrice - marketAverage) / Math.max(demandPrice, 1), -0.2, 0.2) : 0;
  const recommendedOffer = clamp(
    Math.round(offerPrice + Math.max(minProfit, spread * urgencyFactor + spread * marketBias)),
    offerPrice,
    maxAcceptable,
  );
  const stats = await getNegotiationStats();
  const historicalBias = clamp(stats.successfulNegotiations / Math.max(1, stats.totalNegotiations), 0, 1);
  return {
    recommendedOffer,
    minAcceptable: Math.max(offerPrice, demandPrice - minProfit),
    maxOffer: maxAcceptable,
    reasoning: `Spread ${spread} Kč, urgence ${urgency}, ${daysOnMarket} dní na trhu, accepted history ${Math.round(historicalBias * 100)}%`,
    confidenceScore: clamp(Math.round(55 + Math.min(35, daysOnMarket * 2 + spread / 500 + historicalBias * 10)), 0, 100),
  };
};

export const calculate = async (req: Request, res: Response): Promise<void> => {
  res.json(await calculateNegotiation(req.body ?? {}));
};

export const counter = async (req: Request, res: Response): Promise<void> => {
  const currentOffer = Number(req.body?.currentOffer || 0);
  const counterPrice = Number(req.body?.counterPrice || 0);
  const demandPrice = Number(req.body?.demandPrice || 0);
  const minProfit = Number(req.body?.minProfit || (await loadNegotiationSettings()).minProfit);
  res.json(await decideNegotiationCounter(currentOffer, counterPrice, demandPrice, minProfit));
};

export const save = async (req: Request, res: Response): Promise<void> => {
  await saveNegotiation({
    matchKey: String(req.body?.matchKey || ''),
    offerPrice: req.body?.offerPrice !== undefined ? Number(req.body.offerPrice) : undefined,
    counterPrice: req.body?.counterPrice !== undefined ? Number(req.body.counterPrice) : undefined,
    finalPrice: req.body?.finalPrice !== undefined ? Number(req.body.finalPrice) : undefined,
    status: String(req.body?.status || 'pending') as any,
    aiSuggested: !!req.body?.aiSuggested,
  });

  if (req.body?.patternType) {
    await updatePatternUsage(String(req.body.patternType), ['accepted', 'counter'].includes(String(req.body?.status || '')));
  }
  res.json({ success: true });
};

export const history = async (req: Request, res: Response): Promise<void> => {
  const rows = await getNegotiationHistory(req.params.matchKey);
  res.json({
    history: rows.map((row) => ({
      ...row,
      action: row.status,
    })),
  });
};

export const logs = async (_req: Request, res: Response): Promise<void> => {
  const rows = await queryAll<any>(
    `SELECT * FROM negotiation_history ORDER BY created_at DESC LIMIT 200`,
    [],
    `SELECT * FROM negotiation_history ORDER BY created_at DESC LIMIT 200`,
    [],
  );
  res.json({
    logs: rows.map((row) => ({
      id: row.id,
      match_key: row.match_key,
      action: row.status === 'accepted' ? 'accept' : row.status === 'rejected' ? 'reject' : row.status === 'cancelled' ? 'manual_review' : 'counter',
      counter_price: row.counter_price,
      message: row.status,
      ai_suggested: !!row.ai_suggested,
      created_at: row.created_at,
    })),
  });
};

export const analyzeMessageRoute = async (req: Request, res: Response): Promise<void> => {
  const message = String(req.body?.message || '');
  res.json({ analysis: analyzeNegotiationMessage(message) });
};

export const autoCounter = async (req: Request, res: Response): Promise<void> => {
  const matchKey = String(req.body?.matchKey || '');
  const counterPrice = Number(req.body?.counterPrice || 0);
  const currentOffer = Number(req.body?.currentOffer || counterPrice);
  const demandPrice = Number(req.body?.demandPrice || counterPrice);
  const minProfit = Number(req.body?.minProfit || (await loadNegotiationSettings()).minProfit);
  const response = await decideNegotiationCounter(currentOffer, counterPrice, demandPrice, minProfit, matchKey ? await getNegotiationContext(matchKey) : undefined);
  if (matchKey) {
    await saveNegotiationHistory(matchKey, response.action, response.counterPrice, response.message, true);
  }
  res.json(response);
};
