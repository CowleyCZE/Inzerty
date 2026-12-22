import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../database.js';
import * as utils from '../utils/index.js';
import {
  buildPriorityDashboard,
  calculatePriority,
  getPriority,
  getPriorityScore,
  getPrioritySettings,
  getPriorityWeightsResponse,
  getUserCapacity,
  saveWeights,
} from './priority.controller.js';

vi.mock('../database.js', () => ({
  getPriorityWeights: vi.fn(async () => null),
  savePriorityWeights: vi.fn(async () => undefined),
}));

vi.mock('../utils/index.js', () => ({
  queryAll: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
  runQuery: vi.fn(async () => undefined),
  clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
  parseJson: (value: string | null | undefined, fallback: unknown) => {
    if (!value) return fallback;
    try { return JSON.parse(value); } catch { return fallback; }
  },
}));

/** queryOne mock podle SQL: kapacita, počet aktivních obchodů, fraud, trend. */
const stubQueries = (opts: {
  capacityRow?: unknown;
  activeDeals?: number;
  fraudRisk?: number | null;
  settingsRow?: unknown;
} = {}) => {
  vi.mocked(utils.queryOne).mockImplementation((async (sql: string) => {
    if (sql.includes('FROM user_capacity')) return opts.capacityRow ?? null;
    if (sql.includes('FROM deal_states')) return { count: opts.activeDeals ?? 0 };
    if (sql.includes('fraud_analysis_history')) {
      return opts.fraudRisk == null ? null : { risk_score: opts.fraudRisk };
    }
    if (sql.includes('FROM priority_settings')) return opts.settingsRow ?? null;
    if (sql.includes('FROM market_trends')) return null;
    return null;
  }) as never);
  vi.mocked(utils.queryAll).mockResolvedValue([] as never);
};

const mockRes = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = vi.fn((code: number) => { res.statusCode = code; return res; });
  res.json = vi.fn((body: unknown) => { res.body = body; return res; });
  return res;
};

const matchContext = (offerPrice: number, demandPrice: number) => ({
  matchKey: 'a__b',
  offer: { id: '1', title: 'iPhone 13', price: String(offerPrice), price_value: offerPrice, location: 'Praha', url: 'https://example.cz/a' },
  demand: { id: '2', title: 'iPhone 13', price: String(demandPrice), price_value: demandPrice, location: 'Praha', url: 'https://example.cz/b' },
  meta: null,
  similarityScore: 90,
  isAiMatch: true,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(database.getPriorityWeights).mockResolvedValue(null as never);
  stubQueries();
});

describe('váhy priority', () => {
  it('bez uložených vah vrátí výchozí 30/25/20/15/10', async () => {
    expect(await getPriorityWeightsResponse()).toEqual({
      profit_weight: 30, trust_weight: 25, urgency_weight: 20, market_weight: 15, capacity_weight: 10,
    });
  });

  it('uložené váhy (0–1) převede na procenta', async () => {
    vi.mocked(database.getPriorityWeights).mockResolvedValue({
      profitability_weight: 0.4, trustworthiness_weight: 0.2, urgency_weight: 0.2,
      market_trend_weight: 0.1, capacity_weight: 0.1,
    } as never);
    expect((await getPriorityWeightsResponse()).profit_weight).toBe(40);
  });

  it('saveWeights převede procenta z GUI zpět na 0–1', async () => {
    const res = mockRes();
    await saveWeights(
      { body: { profit_weight: 40, trust_weight: 20, urgency_weight: 20, market_weight: 10, capacity_weight: 10 } } as never,
      res,
    );
    expect(database.savePriorityWeights).toHaveBeenCalledWith({
      profitability: 0.4, trustworthiness: 0.2, urgency: 0.2, marketTrend: 0.1, capacity: 0.1,
    });
    expect(res.body.success).toBe(true);
  });
});

describe('nastavení a kapacita', () => {
  it('bez řádku vrátí výchozí nastavení prioritizace', async () => {
    const s = await getPrioritySettings();
    expect(s).toMatchObject({ enabled: false, min_priority_score: 50, notification_threshold: 80, sort_order: 'sestupně' });
  });

  it('kapacita: plný stav při vyčerpání aktivních obchodů', async () => {
    stubQueries({ capacityRow: { max_deals: 2, preferred_brands: '["Apple"]' }, activeDeals: 2 });
    const c = await getUserCapacity();
    expect(c.available_capacity).toBe(0);
    expect(c.workload_status).toBe('plný');
    expect(c.preferred_brands).toEqual(['Apple']);
  });

  it('kapacita: volný stav bez aktivních obchodů', async () => {
    stubQueries({ capacityRow: { max_deals: 10, preferred_brands: null }, activeDeals: 0 });
    const c = await getUserCapacity();
    expect(c.capacity_percentage).toBe(100);
    expect(c.workload_status).toBe('volný');
  });
});

describe('getPriorityScore', () => {
  it('zisková shoda bez fraud rizika má vysoké skóre', async () => {
    const score = await getPriorityScore(matchContext(6000, 12000) as never);
    expect(score.components.profitScore).toBe(50);
    expect(score.components.trustScore).toBe(100);
    expect(score.overallScore).toBeGreaterThanOrEqual(45);
    expect(score.recommendation).not.toBe('skip');
  });

  it('vysoké fraud riziko sráží trust i celkové skóre', async () => {
    stubQueries({ fraudRisk: 90 });
    const risky = await getPriorityScore(matchContext(6000, 12000) as never);
    expect(risky.components.trustScore).toBe(10);
    stubQueries({ fraudRisk: null });
    const clean = await getPriorityScore(matchContext(6000, 12000) as never);
    expect(risky.overallScore).toBeLessThan(clean.overallScore);
  });

  it('nulový zisk = profitScore 0', async () => {
    const score = await getPriorityScore(matchContext(12000, 12000) as never);
    expect(score.components.profitScore).toBe(0);
  });
});

describe('dashboard a routery', () => {
  it('prázdný dashboard má nulové statistiky', async () => {
    const d = await buildPriorityDashboard();
    expect(d.matches).toEqual([]);
    expect(d.stats).toMatchObject({ totalMatches: 0, avgScore: 0 });
  });

  it('getPriority pro neexistující shodu vrátí 404', async () => {
    const res = mockRes();
    await getPriority({ params: { matchKey: 'x__y' } } as never, res);
    expect(res.statusCode).toBe(404);
  });

  it('calculatePriority bez matchKey vrátí 400', async () => {
    const res = mockRes();
    await calculatePriority({ body: {} } as never, res);
    expect(res.statusCode).toBe(400);
  });

  it('calculatePriority s payloadem spočítá a uloží prioritu', async () => {
    const res = mockRes();
    await calculatePriority(
      { body: { matchKey: 'a__b', match: { offer: { title: 'iPhone 13', price: 6000 }, demand: { title: 'iPhone 13', price: 12000 } } } } as never,
      res,
    );
    expect(res.body.score.matchKey).toBe('a__b');
    expect(utils.runQuery).toHaveBeenCalled(); // persistPriority
  });
});
