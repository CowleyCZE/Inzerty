import { describe, it, expect, vi } from 'vitest';

vi.mock('../database.js', () => ({
  getAllAdsByType: vi.fn(async () => []),
  saveMatch: vi.fn(),
  saveMatchMeta: vi.fn(),
  initDealState: vi.fn(),
  getResolvedMatchKeys: vi.fn(async () => []),
  updateAdModelAi: vi.fn(),
  updateAdEmbedding: vi.fn(),
  usingPostgres: vi.fn(() => false),
  isPgVectorAvailable: vi.fn(() => false),
  getPgVectorSimilarities: vi.fn(),
  saveAd: vi.fn(),
}));

vi.mock('../utils/logger.js', () => ({
  pushRuntimeLog: vi.fn(),
}));

describe('Arbitrážní fixní náklady (ARBITRAGE_FIXED_COST)', () => {
  const now = new Date().toISOString();

  it('výchozí náklady 400 Kč: cena 400 dává nulový profit, 1000 Kč nad nulou', async () => {
    const prev = process.env.ARBITRAGE_FIXED_COST;
    delete process.env.ARBITRAGE_FIXED_COST;
    try {
      const { computeOpportunityScore } = await import('./matching.service.js');
      expect(computeOpportunityScore(400, 0, now, now)).toBe(25);
      expect(computeOpportunityScore(500, 0, now, now)).toBeGreaterThan(25);
      expect(computeOpportunityScore(1000, 0, now, now)).toBe(28);
    } finally {
      if (prev === undefined) delete process.env.ARBITRAGE_FIXED_COST;
      else process.env.ARBITRAGE_FIXED_COST = prev;
    }
  });

  it('změněná konstanta mění výpočet', async () => {
    const prev = process.env.ARBITRAGE_FIXED_COST;
    try {
      const { computeOpportunityScore } = await import('./matching.service.js');
      process.env.ARBITRAGE_FIXED_COST = '0';
      expect(computeOpportunityScore(400, 0, now, now)).toBe(27);
      process.env.ARBITRAGE_FIXED_COST = '1000';
      expect(computeOpportunityScore(1000, 0, now, now)).toBe(25);
      process.env.ARBITRAGE_FIXED_COST = 'nonsense';
      expect(computeOpportunityScore(400, 0, now, now)).toBe(25);
    } finally {
      if (prev === undefined) delete process.env.ARBITRAGE_FIXED_COST;
      else process.env.ARBITRAGE_FIXED_COST = prev;
    }
  });
});
