import { describe, it, expect, vi, beforeEach } from 'vitest';
import { findMatches } from './matching.service.js';
import * as database from '../database.js';

// Mocks
vi.mock('../database.js', () => ({
  getAllAdsByType: vi.fn(),
  saveMatch: vi.fn(),
  saveMatchMeta: vi.fn(),
  initDealState: vi.fn(),
  getResolvedMatchKeys: vi.fn(() => []),
  getExistingMatches: vi.fn(() => []),
  markMatchStale: vi.fn(() => true),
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
    vi.mocked(database.getExistingMatches).mockResolvedValue([]);
    vi.mocked(database.markMatchStale).mockResolvedValue(true);
    vi.mocked(database.saveMatch).mockResolvedValue('inserted');
  });

  it('returns empty when no ads available', async () => {
    vi.mocked(database.getAllAdsByType).mockResolvedValue([]);
    
    const result = await findMatches({ comparisonMethod: 'local-keyword' });
    
    expect(result.data).toEqual([]);
    expect(result.summary.totalMatches).toBe(0);
  });

  it('matches ad perfectly when demand and offer match', async () => {
    // Override the mock for this specific test
    vi.mocked((await import('../utils/index.js')).ollamaManager.checkStatus).mockResolvedValue(true);

    const mockOffer = {
      id: 'o1',
      brand: 'Apple',
      url: 'url1',
      price: '10000',
      title: 'iPhone 13 Pro 128GB',
      description: 'Super stav',
      date_posted: new Date().toISOString(),
      model_ai: 'iPhone 13 Pro 128GB'
    };
    const mockDemand = {
      id: 'd1',
      brand: 'Apple',
      url: 'url2',
      price: '15000',
      title: 'Koupím iPhone 13 Pro 128GB',
      description: 'Rychlé jednání',
      date_posted: new Date().toISOString(),
      model_ai: 'iPhone 13 Pro 128GB'
    };

    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [mockOffer];
      if (type === 'poptavka') return [mockDemand];
      return [];
    }) as any);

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
     const mockOffer = {
      id: 'o1',
      brand: 'Apple',
      url: 'url1',
      price: '20000',
      title: 'iPhone 13 Pro 128GB',
      description: 'Super stav',
    };
    const mockDemand = {
      id: 'd1',
      brand: 'Apple',
      url: 'url2',
      price: '15000',
      title: 'Koupím iPhone 13 Pro 128GB',
      description: 'Rychlé jednání',
    };

    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [mockOffer];
      if (type === 'poptavka') return [mockDemand];
      return [];
    }) as any);

    const result = await findMatches({ comparisonMethod: 'local-keyword' });
    
    expect(result.data.length).toBe(0);
  });

  it('matches offer when demand lists multiple storage variants (e.g. 256GB/512GB/1TB)', async () => {
    vi.mocked((await import('../utils/index.js')).ollamaManager.checkStatus).mockResolvedValue(true);

    const mockOffer = {
      id: 'o1',
      brand: 'Apple',
      url: 'url1',
      price: '20000',
      title: 'iPhone 17 Pro 256GB',
      description: 'Prodám',
      date_posted: new Date().toISOString(),
      model_ai: 'iPhone 17 Pro 256GB',
    };
    const mockDemand = {
      id: 'd1',
      brand: 'Apple',
      url: 'url2',
      price: '25000',
      // Poptávka uvádí více storage variant — libovolná z nich musí matchovat
      title: 'KOUPÍM - iPhone 17 Pro 256GB/512GB/1TB/2TB',
      description: 'Různé varianty',
      date_posted: new Date().toISOString(),
      model_ai: 'iPhone 17 Pro',
    };

    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [mockOffer];
      if (type === 'poptavka') return [mockDemand];
      return [];
    }) as any);

    const result = await findMatches({ comparisonMethod: 'ollama' });
    // Nabídka 256GB musí pasovat na poptávku s 256GB/512GB/1TB/2TB
    expect(result.data.length).toBe(1);
  });

  it('does not match when offer storage is not in demand storage variants', async () => {
    vi.mocked((await import('../utils/index.js')).ollamaManager.checkStatus).mockResolvedValue(true);

    const mockOffer = {
      id: 'o1',
      brand: 'Apple',
      url: 'url1',
      price: '20000',
      title: 'iPhone 17 Pro 128GB',
      description: 'Prodám',
      date_posted: new Date().toISOString(),
      model_ai: 'iPhone 17 Pro 128GB',
    };
    const mockDemand = {
      id: 'd1',
      brand: 'Apple',
      url: 'url2',
      price: '25000',
      title: 'KOUPÍM - iPhone 17 Pro 256GB/512GB',
      description: '',
      date_posted: new Date().toISOString(),
      model_ai: 'iPhone 17 Pro',
    };

    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [mockOffer];
      if (type === 'poptavka') return [mockDemand];
      return [];
    }) as any);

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


  it('nespojí Samsung S23 s poptávkou na S Ultra (audit)', async () => {
    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [{
        id: 'o1', brand: 'Samsung', url: 'url1', price: '5 200 Kč',
        title: 'Samsung Samsung S23 8/128GB - pěkný stav', description: 'Pěkný stav',
        date_posted: new Date().toISOString(), model_ai: 'Galaxy S23',
      }];
      if (type === 'poptavka') return [{
        id: 'd1', brand: 'Samsung', url: 'url2', price: '7 000 Kč',
        title: 'Koupím samsung S ultra, v top stavu', description: 'Hledám Ultru',
        date_posted: new Date().toISOString(), model_ai: 'Galaxy S Ultra',
      }];
      return [];
    }) as any);

    const result = await findMatches({ comparisonMethod: 'local-keyword' });
    expect(result.data.length).toBe(0);
  });

  it('placeholder ceny do porovnání nevstupují', async () => {
    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [{
        id: 'o1', brand: 'Apple', url: 'url1', price: '1 Kč',
        title: 'iPhone 13 Pro 128GB', description: 'ČTI POPISEK',
        date_posted: new Date().toISOString(), model_ai: 'iPhone 13 Pro',
      }];
      if (type === 'poptavka') return [{
        id: 'd1', brand: 'Apple', url: 'url2', price: '111 111 Kč',
        title: 'Koupím iPhone 13 Pro', description: 'Hledám',
        date_posted: new Date().toISOString(), model_ai: 'iPhone 13 Pro',
      }];
      return [];
    }) as any);

    const result = await findMatches({ comparisonMethod: 'local-keyword' });
    expect(result.data.length).toBe(0);
  });

  it('příslušenství se s poptávkou na telefon nespojí', async () => {
    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [{
        id: 'o1', brand: 'Xiaomi', url: 'url1', price: '150 Kč',
        title: 'Tvrzené sklo pro telefon Xiaomi RedMi 9T', description: 'Nové sklo',
        date_posted: new Date().toISOString(), model_ai: 'Redmi 9T',
      }];
      if (type === 'poptavka') return [{
        id: 'd1', brand: 'Xiaomi', url: 'url2', price: '2 000 Kč',
        title: 'Koupím Xiaomi Redmi 9T', description: 'Hledám telefon',
        date_posted: new Date().toISOString(), model_ai: 'Redmi 9T',
      }];
      return [];
    }) as any);

    const result = await findMatches({ comparisonMethod: 'local-keyword' });
    expect(result.data.length).toBe(0);
  });

  it('similarity není uměle 100 bez embeddingů', async () => {
    vi.mocked((await import('../utils/index.js')).ollamaManager.checkStatus).mockResolvedValue(true);
    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [{
        id: 'o1', brand: 'Apple', url: 'url1', price: '10000',
        title: 'iPhone 13 Pro 128GB graphite záruka', description: 'Super stav',
        date_posted: new Date().toISOString(), model_ai: 'iPhone 13 Pro 128GB',
      }];
      if (type === 'poptavka') return [{
        id: 'd1', brand: 'Apple', url: 'url2', price: '15000',
        title: 'Koupím iPhone 13 Pro', description: 'Rychlé jednání',
        date_posted: new Date().toISOString(), model_ai: 'iPhone 13 Pro',
      }];
      return [];
    }) as any);

    const result = await findMatches({ comparisonMethod: 'ollama' });
    expect(result.data.length).toBe(1);
    expect(result.data[0]?.similarityScore).toBeLessThan(100);
    expect(result.data[0]?.similarityScore).toBeGreaterThan(0);
  });

  it('nespojí iPhone 16e s poptávkou na iPhone Air (audit 2026-12-22)', async () => {
    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [{
        id: 'o1', brand: 'Apple', url: 'url1', price: '9 999 Kč',
        title: 'Apple iPhone 16e 128 GB [černý]', description: 'Nový',
        date_posted: new Date().toISOString(), model_ai: 'iPhone 16e 128GB',
      }];
      if (type === 'poptavka') return [{
        id: 'd1', brand: 'Apple', url: 'url2', price: '12 000 Kč',
        title: 'KOUPÍM iPhone Air-ihned Brno a okolí', description: 'Hledám Air',
        date_posted: new Date().toISOString(), model_ai: 'iPhone Air',
      }];
      return [];
    }) as any);

    const result = await findMatches({ comparisonMethod: 'local-keyword' });
    expect(result.data.length).toBe(0);
  });

  it('zastaralé shody označí stale, kontaktované a s poznámkou zachová', async () => {
    vi.mocked(database.getExistingMatches).mockResolvedValue([
      { matchKey: 'stale1', offerId: 'x', demandId: 'y', status: 'new', resolved: false, note: '' },
      { matchKey: 'contacted1', offerId: 'x', demandId: 'z', status: 'contacted', resolved: false, note: '' },
      { matchKey: 'noted1', offerId: 'x', demandId: 'w', status: 'new', resolved: false, note: 'volat v pondělí' },
      { matchKey: 'url1__url2', offerId: 'o1', demandId: 'd1', status: 'new', resolved: false, note: '' },
    ] as any);
    vi.mocked(database.saveMatch).mockResolvedValue('updated');
    vi.mocked(database.getAllAdsByType).mockImplementation((async (type: string) => {
      if (type === 'nabidka') return [{
        id: 'o1', brand: 'Apple', url: 'url1', price: '10000',
        title: 'iPhone 13 Pro 128GB', description: 'Super stav',
        date_posted: new Date().toISOString(), model_ai: 'iPhone 13 Pro',
      }];
      if (type === 'poptavka') return [{
        id: 'd1', brand: 'Apple', url: 'url2', price: '15000',
        title: 'Koupím iPhone 13 Pro 128GB', description: 'Rychlé jednání',
        date_posted: new Date().toISOString(), model_ai: 'iPhone 13 Pro',
      }];
      return [];
    }) as any);

    const result = await findMatches({ comparisonMethod: 'local-keyword' });
    expect(result.data.length).toBe(1);
    expect(result.summary.updatedMatches).toBe(1);
    expect(result.summary.newMatches).toBe(0);
    expect(result.summary.staleMatches).toBe(1);
    expect(database.markMatchStale).toHaveBeenCalledTimes(1);
    expect(database.markMatchStale).toHaveBeenCalledWith('stale1');
    expect(result.data[0]?.similarityScore).toBeGreaterThanOrEqual(30);
    expect(result.data[0]?.similarityScore).toBeLessThanOrEqual(100);
  });
});
