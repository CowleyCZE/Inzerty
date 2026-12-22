import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../database.js';
import * as utils from '../utils/index.js';
import {
  analyzeFraudForMatch,
  analyzeFull,
  defaultFraudThresholds,
  getFraudReport,
  getSellerReputation,
  saveThresholdsRoute,
  thresholds,
  watchlistAdd,
} from './fraud.controller.js';

vi.mock('../database.js', () => ({
  addToWatchlist: vi.fn(async () => undefined),
  getConversationHistory: vi.fn(async () => []),
  getConversationStats: vi.fn(async () => ({
    totalMessages: 0, userMessages: 0, counterpartMessages: 0, aiGeneratedMessages: 0, lastMessageAt: null,
  })),
  getFraudAnalysisHistory: vi.fn(async () => []),
  getFraudAnalysisStats: vi.fn(async () => ({ total: 0, low: 0, medium: 0, high: 0, critical: 0 })),
  getFraudFlags: vi.fn(async () => []),
  getFraudThresholds: vi.fn(async () => null),
  getNegotiationHistoryLegacy: vi.fn(async () => []),
  getWatchlist: vi.fn(async () => []),
  resolveFraudFlag: vi.fn(async () => undefined),
  saveFraudAnalysis: vi.fn(async () => undefined),
  saveFraudFlag: vi.fn(async () => undefined),
  saveFraudThresholds: vi.fn(async () => undefined),
  removeFromWatchlist: vi.fn(async () => undefined),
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

const mockRes = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = vi.fn((code: number) => { res.statusCode = code; return res; });
  res.json = vi.fn((body: unknown) => { res.body = body; return res; });
  return res;
};

const cleanMatch = {
  offer: {
    title: 'iPhone 13 128GB', price: 9000, location: 'Praha',
    description: 'Telefon v dobrém stavu, baterie 89 %, osobní předání možné.',
    url: 'https://example.cz/a',
  },
  demand: { title: 'Koupím iPhone 13', price: 11000, location: 'Praha', url: 'https://example.cz/b' },
};

const suspiciousMatch = {
  offer: {
    title: 'iPhone 15 Pro Max ihned', price: 4000, location: '',
    description: 'Záloha předem, kurýr, whatsapp',
    url: 'https://example.cz/c',
  },
  demand: { title: 'Koupím iPhone 15 Pro Max', price: 20000, location: '', url: 'https://example.cz/d' },
  arbitrageScore: 16000,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(database.getFraudThresholds).mockResolvedValue(null as never);
  vi.mocked(utils.queryOne).mockResolvedValue(null as never);
});

describe('analyzeFraudForMatch', () => {
  it('čistá shoda má nízké riziko a nezakládá flag ani watchlist', async () => {
    const a = await analyzeFraudForMatch('a__b', cleanMatch);
    expect(a.riskLevel).toBe('low');
    expect(a.riskScore).toBeLessThan(25);
    expect(database.saveFraudAnalysis).toHaveBeenCalledTimes(1);
    expect(database.saveFraudFlag).not.toHaveBeenCalled();
    expect(database.addToWatchlist).not.toHaveBeenCalled();
  });

  it('podezřelá shoda (záloha předem, nereálná cena) má vysoké riziko a flag', async () => {
    const a = await analyzeFraudForMatch('c__d', suspiciousMatch);
    expect(a.riskScore).toBeGreaterThanOrEqual(50);
    expect(['high', 'critical']).toContain(a.riskLevel);
    expect(a.flags.map((f: any) => f.type)).toContain('prepayment');
    expect(database.saveFraudFlag).toHaveBeenCalledTimes(1);
    if (a.riskLevel === 'critical') {
      expect(database.addToWatchlist).toHaveBeenCalledTimes(1);
    }
  });

  it('neexistující shoda bez payloadu vrátí null a nic neuloží', async () => {
    const a = await analyzeFraudForMatch('x__y');
    expect(a).toBeNull();
    expect(database.saveFraudAnalysis).not.toHaveBeenCalled();
  });
});

describe('analyzeFull router', () => {
  it('bez matchKey/match vrátí 400', async () => {
    const res = mockRes();
    await analyzeFull({ body: {} } as never, res);
    expect(res.statusCode).toBe(400);
    expect(database.saveFraudAnalysis).not.toHaveBeenCalled();
  });
});

describe('prahy fraudu', () => {
  it('bez uložených prahů vrátí výchozí', async () => {
    const res = mockRes();
    await thresholds({} as never, res);
    expect(res.body.thresholds).toEqual(defaultFraudThresholds);
  });

  it('uložení prahů předá hodnoty do DB', async () => {
    const res = mockRes();
    await saveThresholdsRoute(
      { body: { low_risk_max: 10, medium_risk_max: 30, high_risk_max: 60, critical_risk_min: 70, auto_watchlist_threshold: 70, enabled: false } } as never,
      res,
    );
    expect(database.saveFraudThresholds).toHaveBeenCalledWith({
      lowRiskMax: 10, mediumRiskMax: 30, highRiskMax: 60,
      criticalRiskMin: 70, autoWatchlistThreshold: 70, enabled: false,
    });
    expect(res.body.success).toBe(true);
  });
});

describe('watchlist', () => {
  it('chybějící povinná pole vrátí 400 a nic neuloží', async () => {
    const res = mockRes();
    await watchlistAdd({ body: { sellerIdentifier: 'x' } } as never, res);
    expect(res.statusCode).toBe(400);
    expect(database.addToWatchlist).not.toHaveBeenCalled();
  });

  it('riskScore mimo 0–100 vrátí 400', async () => {
    const res = mockRes();
    await watchlistAdd(
      { body: { sellerIdentifier: 'x', reason: 'podvod', riskScore: 150 } } as never,
      res,
    );
    expect(res.statusCode).toBe(400);
  });

  it('platný záznam uloží a vrátí 201', async () => {
    const res = mockRes();
    await watchlistAdd(
      { body: { sellerIdentifier: 'x', reason: 'podvod', riskScore: 90 } } as never,
      res,
    );
    expect(res.statusCode).toBe(201);
    expect(database.addToWatchlist).toHaveBeenCalledWith(
      expect.objectContaining({ sellerIdentifier: 'x', riskScore: 90 }),
    );
  });
});

describe('reputace a report', () => {
  it('neznámý prodejce má neutrální reputaci 50', async () => {
    vi.mocked(utils.queryOne)
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce({ count: 0 } as never);
    const r = await getSellerReputation('neznamy');
    expect(r.reputation_score).toBe(50);
    expect(r.fraud_flags_count).toBe(0);
  });

  it('prodejce na watchlistu má sníženou reputaci', async () => {
    vi.mocked(utils.queryOne)
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce({ count: 2 } as never);
    const r = await getSellerReputation('podezrely');
    expect(r.reputation_score).toBe(20);
  });

  it('report agreguje statistiky a nejčastější typy flagů', async () => {
    vi.mocked(database.getFraudAnalysisStats).mockResolvedValue(
      { total: 3, low: 1, medium: 1, high: 1, critical: 0 } as never,
    );
    vi.mocked(database.getFraudFlags).mockResolvedValue([
      { flags: JSON.stringify([{ type: 'prepayment' }, { type: 'pressure' }]) },
      { flags: JSON.stringify([{ type: 'prepayment' }]) },
    ] as never);
    vi.mocked(database.getWatchlist).mockResolvedValue([{ seller_identifier: 'x' }] as never);
    const { report } = await getFraudReport();
    expect(report.totalAnalyzed).toBe(3);
    expect(report.watchlistCount).toBe(1);
    expect(report.topFraudTypes[0]).toEqual({ type: 'prepayment', count: 2 });
  });
});
