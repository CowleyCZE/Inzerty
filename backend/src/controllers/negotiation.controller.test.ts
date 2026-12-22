import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../database.js';
import * as utils from '../utils/index.js';
import {
  analyzeMessageRoute,
  analyzeNegotiationMessage,
  autoCounter,
  calculateNegotiation,
  decideNegotiationCounter,
  loadNegotiationSettings,
  saveSettingsRoute,
} from './negotiation.controller.js';

vi.mock('../database.js', () => ({
  getNegotiationHistoryLegacy: vi.fn(async () => []),
  getNegotiationStats: vi.fn(async () => ({ totalNegotiations: 0, successfulNegotiations: 0 })),
  getConversationStats: vi.fn(async () => ({
    totalMessages: 0, userMessages: 0, counterpartMessages: 0, aiGeneratedMessages: 0, lastMessageAt: null,
  })),
  getNegotiationPatterns: vi.fn(async () => []),
  updatePatternUsage: vi.fn(async () => undefined),
  saveNegotiation: vi.fn(async () => undefined),
}));

vi.mock('../utils/index.js', () => ({
  queryAll: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
  runQuery: vi.fn(async () => undefined),
  clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
}));

const mockRes = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = vi.fn((code: number) => { res.statusCode = code; return res; });
  res.json = vi.fn((body: unknown) => { res.body = body; return res; });
  return res;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(utils.queryOne).mockResolvedValue(null as never);
  vi.mocked(database.getNegotiationStats).mockResolvedValue(
    { totalNegotiations: 0, successfulNegotiations: 0 } as never,
  );
});

describe('analyzeNegotiationMessage (heuristika, ne AI)', () => {
  it('pozná protinabídku s cenou a kladný sentiment', () => {
    const a = analyzeNegotiationMessage('Díky, nabízím 8 500 Kč, domluveno?');
    expect(a.contains_counter_offer).toBe(true);
    expect(a.extracted_price).toBe(8500);
    expect(a.sentiment).toBe('positive');
  });

  it('pozná odmítnutí a urgenci', () => {
    const a = analyzeNegotiationMessage('Nechci, to je přehnané. Potřebuji to ihned.');
    expect(a.sentiment).toBe('negative');
    expect(a.urgency).toBe('high');
    expect(a.contains_counter_offer).toBe(false);
  });

  it('prázdná zpráva je neutrální bez ceny', () => {
    const a = analyzeNegotiationMessage('');
    expect(a).toMatchObject({ contains_counter_offer: false, sentiment: 'neutral', urgency: 'low' });
    expect(a.extracted_price).toBeUndefined();
  });
});

describe('decideNegotiationCounter', () => {
  it('přijme protinabídku v limitu zisku', async () => {
    // demand 12000, minProfit 1000 -> maxAcceptable 11000
    const r = await decideNegotiationCounter(9000, 10500, 12000, 1000);
    expect(r.action).toBe('accept');
    expect(r.counterPrice).toBe(10500);
  });

  it('odmítne protinabídku nad poptávkovou cenou', async () => {
    const r = await decideNegotiationCounter(9000, 13000, 12000, 1000);
    expect(r.action).toBe('reject');
    expect(r.counterPrice).toBeUndefined();
  });

  it('navrhne protinabídku mezi nabídkou a limitem', async () => {
    const r = await decideNegotiationCounter(9000, 11500, 12000, 1000);
    expect(r.action).toBe('counter');
    expect(r.counterPrice).toBeGreaterThan(9000);
    expect(r.counterPrice).toBeLessThanOrEqual(11000);
  });
});

describe('calculateNegotiation', () => {
  it('doporučená nabídka zůstává mezi nabídkou a stropem zisku', async () => {
    const r = await calculateNegotiation({ offerPrice: 9000, demandPrice: 12000, minProfit: 1000 });
    expect(r.recommendedOffer).toBeGreaterThanOrEqual(9000);
    expect(r.recommendedOffer).toBeLessThanOrEqual(11000);
    expect(r.maxOffer).toBe(11000);
    expect(r.confidenceScore).toBeGreaterThanOrEqual(0);
    expect(r.confidenceScore).toBeLessThanOrEqual(100);
  });

  it('bez minProfit použije uložené nastavení (výchozí 1000)', async () => {
    const r = await calculateNegotiation({ offerPrice: 9000, demandPrice: 12000 });
    expect(r.maxOffer).toBe(11000);
  });
});

describe('nastavení vyjednávání', () => {
  it('bez řádku v DB vrátí výchozí nastavení', async () => {
    const s = await loadNegotiationSettings();
    expect(s).toMatchObject({ enabled: false, minProfit: 1000, requireManualFinal: true });
  });

  it('řádek z DB se namapuje včetně booleanů', async () => {
    vi.mocked(utils.queryOne).mockResolvedValue({
      enabled: 1, min_profit: 2000, max_discount_percent: 20,
      auto_accept_threshold: 7000, max_auto_negotiations: 5, require_manual_final: 0,
    } as never);
    const s = await loadNegotiationSettings();
    expect(s).toEqual({
      enabled: true, minProfit: 2000, maxDiscountPercent: 20,
      autoAcceptThreshold: 7000, maxAutoNegotiations: 5, requireManualFinal: false,
    });
  });

  it('saveSettingsRoute uloží a vrátí nastavení', async () => {
    const res = mockRes();
    await saveSettingsRoute({ body: { enabled: true, minProfit: 1500 } } as never, res);
    expect(utils.runQuery).toHaveBeenCalledTimes(1);
    expect(res.body.success).toBe(true);
    expect(res.body.settings).toMatchObject({ enabled: true, minProfit: 1500, requireManualFinal: true });
  });
});

describe('routery', () => {
  it('analyzeMessageRoute bez zprávy vrátí neutrální analýzu', async () => {
    const res = mockRes();
    await analyzeMessageRoute({ body: {} } as never, res);
    expect(res.body.analysis.sentiment).toBe('neutral');
  });

  it('autoCounter s matchKey uloží historii, bez něj ne', async () => {
    const res = mockRes();
    await autoCounter(
      { body: { matchKey: 'a__b', counterPrice: 10500, currentOffer: 9000, demandPrice: 12000, minProfit: 1000 } } as never,
      res,
    );
    expect(res.body.action).toBe('accept');
    expect(database.saveNegotiation).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    const res2 = mockRes();
    await autoCounter(
      { body: { counterPrice: 10500, currentOffer: 9000, demandPrice: 12000, minProfit: 1000 } } as never,
      res2,
    );
    expect(database.saveNegotiation).not.toHaveBeenCalled();
  });
});
