import { describe, it, expect, vi, beforeEach } from 'vitest';
import { findMatches } from './matching.service.js';
import * as database from '../database.js';
import type { AdRow } from '../database/types.js';

const makeAd = (overrides: Partial<AdRow> & Pick<AdRow, 'id' | 'title' | 'url'>): AdRow => ({
  price: null,
  price_value: null,
  location: null,
  description: null,
  date_posted: new Date().toISOString(),
  image_url: null,
  ad_type: 'nabidka',
  brand: '',
  scraped_at: new Date().toISOString(),
  model_ai: null,
  embedding: null,
  source: 'bazoscz',
  external_id: null,
  posted_at: null,
  seller_info: null,
  metadata: null,
  ...overrides,
});

// Mocks
vi.mock('../database.js', () => ({
  getAllAdsByType: vi.fn(),
  saveMatch: vi.fn(),
  saveMatchMeta: vi.fn(),
  initDealState: vi.fn(),
  getResolvedMatchKeys: vi.fn(() => []),
  updateAdModelAi: vi.fn(),
  updateAdEmbedding: vi.fn(),
  usingPostgres: vi.fn(() => false),
  isPgVectorAvailable: vi.fn(() => false),
  getPgVectorSimilarities: vi.fn(),
}));

vi.mock('../utils/logger.js', () => ({
  pushRuntimeLog: vi.fn(),
}));

vi.mock('../utils/index.js', () => ({
  ollamaManager: {
    checkStatus: vi.fn(() => false),
    getModel: vi.fn(() => 'test-model'),
    createUrl: vi.fn(() => 'http://localhost:11434/api/generate'),
  },
  getAICacheKey: vi.fn(),
  getCachedAIResponse: vi.fn(),
  setCachedAIResponse: vi.fn(),
}));

describe('Matching Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns empty when no ads available', async () => {
    vi.mocked(database.getAllAdsByType).mockResolvedValue([]);
    
    const result = await findMatches({ comparisonMethod: 'local-keyword' });
    
    expect(result.data).toEqual([]);
    expect(result.summary.totalMatches).toBe(0);
  });

  it('odečítá fixní náklady (výchozí 400 Kč) od arbitrážního zisku', async () => {
    vi.mocked((await import('../utils/index.js')).ollamaManager.checkStatus).mockResolvedValue(true);

    const mockOffer = makeAd({
      id: 'o1',
      brand: 'Apple',
      url: 'url1',
      price: '10000',
      title: 'iPhone 13 Pro 128GB',
      description: 'Super stav',
      model_ai: 'iPhone 13 Pro 128GB',
    });
    const mockDemand = makeAd({
      id: 'd1',
      brand: 'Apple',
      url: 'url2',
      price: '15000',
      title: 'Koupím iPhone 13 Pro 128GB',
      description: 'Rychlé jednání',
      ad_type: 'poptavka',
      model_ai: 'iPhone 13 Pro 128GB',
    });
    vi.mocked(database.getAllAdsByType).mockImplementation(async (type) => {
      if (type === 'nabidka') return [mockOffer];
      if (type === 'poptavka') return [mockDemand];
      return [];
    });

    const result = await findMatches({ comparisonMethod: 'ollama' });

    expect(result.data.length).toBe(1);
    expect(result.data[0]?.arbitrageScore).toBe(5000);
    expect(result.data[0]?.expectedNetProfit).toBe(4600); // 5000 - 400
  });

  it('matches ad perfectly when demand and offer match', async () => {
    // Override the mock for this specific test
    vi.mocked((await import('../utils/index.js')).ollamaManager.checkStatus).mockResolvedValue(true);

    const mockOffer = makeAd({
      id: 'o1',
      brand: 'Apple',
      url: 'url1',
      price: '10000',
      title: 'iPhone 13 Pro 128GB',
      description: 'Super stav',
      ad_type: 'nabidka',
      model_ai: 'iPhone 13 Pro 128GB',
    });
    const mockDemand = makeAd({
      id: 'd1',
      brand: 'Apple',
      url: 'url2',
      price: '15000',
      title: 'Koupím iPhone 13 Pro 128GB',
      description: 'Rychlé jednání',
      ad_type: 'poptavka',
      model_ai: 'iPhone 13 Pro 128GB',
    });

    vi.mocked(database.getAllAdsByType).mockImplementation(async (type) => {
      if (type === 'nabidka') return [mockOffer];
      if (type === 'poptavka') return [mockDemand];
      return [];
    });

    const result = await findMatches({ comparisonMethod: 'ollama' });
    
    expect(result.data.length).toBe(1);
    expect(result.data[0]?.offer.id).toBe('o1');
    expect(result.data[0]?.demand.id).toBe('d1');
    expect(result.data[0]?.arbitrageScore).toBe(5000); // 15000 - 10000
    
    // Verify database calls
    expect(database.saveMatch).toHaveBeenCalledWith('o1', 'd1', expect.any(Number), true);
    expect(database.initDealState).toHaveBeenCalledWith('url1__url2');
  });

  it('ignores matches where offer is more expensive than demand', async () => {
    const mockOffer = makeAd({
      id: 'o1',
      brand: 'Apple',
      url: 'url1',
      price: '20000',
      title: 'iPhone 13 Pro 128GB',
      description: 'Super stav',
    });
    const mockDemand = makeAd({
      id: 'd1',
      brand: 'Apple',
      url: 'url2',
      price: '15000',
      title: 'Koupím iPhone 13 Pro 128GB',
      description: 'Rychlé jednání',
      ad_type: 'poptavka',
    });

    vi.mocked(database.getAllAdsByType).mockImplementation(async (type) => {
      if (type === 'nabidka') return [mockOffer];
      if (type === 'poptavka') return [mockDemand];
      return [];
    });

    const result = await findMatches({ comparisonMethod: 'local-keyword' });
    
    expect(result.data.length).toBe(0);
  });

  it('matches offer when demand lists multiple storage variants (e.g. 256GB/512GB/1TB)', async () => {
    vi.mocked((await import('../utils/index.js')).ollamaManager.checkStatus).mockResolvedValue(true);

    const mockOffer = makeAd({
      id: 'o1',
      brand: 'Apple',
      url: 'url1',
      price: '20000',
      title: 'iPhone 17 Pro 256GB',
      description: 'Prodám',
      model_ai: 'iPhone 17 Pro 256GB',
    });
    const mockDemand = makeAd({
      id: 'd1',
      brand: 'Apple',
      url: 'url2',
      price: '25000',
      // Poptávka uvádí více storage variant — libovolná z nich musí matchovat
      title: 'KOUPÍM - iPhone 17 Pro 256GB/512GB/1TB/2TB',
      description: 'Různé varianty',
      ad_type: 'poptavka',
      model_ai: 'iPhone 17 Pro',
    });

    vi.mocked(database.getAllAdsByType).mockImplementation(async (type) => {
      if (type === 'nabidka') return [mockOffer];
      if (type === 'poptavka') return [mockDemand];
      return [];
    });

    const result = await findMatches({ comparisonMethod: 'ollama' });
    // Nabídka 256GB musí pasovat na poptávku s 256GB/512GB/1TB/2TB
    expect(result.data.length).toBe(1);
  });

  it('does not match when offer storage is not in demand storage variants', async () => {
    vi.mocked((await import('../utils/index.js')).ollamaManager.checkStatus).mockResolvedValue(true);

    const mockOffer = makeAd({
      id: 'o1',
      brand: 'Apple',
      url: 'url1',
      price: '20000',
      title: 'iPhone 17 Pro 128GB',
      description: 'Prodám',
      model_ai: 'iPhone 17 Pro 128GB',
    });
    const mockDemand = makeAd({
      id: 'd1',
      brand: 'Apple',
      url: 'url2',
      price: '25000',
      title: 'KOUPÍM - iPhone 17 Pro 256GB/512GB',
      description: '',
      ad_type: 'poptavka',
      model_ai: 'iPhone 17 Pro',
    });

    vi.mocked(database.getAllAdsByType).mockImplementation(async (type) => {
      if (type === 'nabidka') return [mockOffer];
      if (type === 'poptavka') return [mockDemand];
      return [];
    });

    const result = await findMatches({ comparisonMethod: 'ollama' });
    // Nabídka 128GB nesmí matchovat poptávku vyžadující 256GB nebo 512GB
    expect(result.data.length).toBe(0);
  });

  it('populates priceTrustScore from actual offer prices (not always 60)', async () => {
    // Přímý unit test exportované funkce priceTrustScore
    const { priceTrustScore } = await import('./matching.service.js');

    // Žádný baseline → fallback 60
    expect(priceTrustScore(20000, 0)).toBe(60);

    // Odchylka < 10 % od mediánu → score 100
    expect(priceTrustScore(20000, 20000)).toBe(100);
    expect(priceTrustScore(21000, 20000)).toBe(100); // 5 % odchylka

    // Odchylka 10–20 % → score 80
    expect(priceTrustScore(23000, 20000)).toBe(80); // 15 % odchylka

    // Odchylka > 50 % → score 20
    expect(priceTrustScore(32000, 20000)).toBe(20); // 60 % odchylka
  });

});
