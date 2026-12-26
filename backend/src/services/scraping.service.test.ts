import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { scrapeAllBrands, scrapeUrl, extractImageUrl, isMockScrapeEnabled, resetSourceGuardForTests } from './scraping.service.js';
import * as database from '../database.js';
import * as cheerio from 'cheerio';

vi.mock('../database.js', () => ({
  saveAd: vi.fn(),
  getRecentScrapedUrls: vi.fn(() => []),
  getScrapeCheckpoint: vi.fn(() => null),
  updateScrapeCheckpoint: vi.fn(),
}));

vi.mock('../utils/logger.js', () => ({
  pushRuntimeLog: vi.fn(),
}));

const SELECTORS = {
  item: '.inzeraty.inzeratyflex', title: '.nadpis', price: '.inzeratycena',
  date: '.velikost10', link: '.nadpis a', description: '.popis',
  location: '.inzeratylok', image: '.obrazek',
};

describe('Scraping Service', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    resetSourceGuardForTests();
    process.env = { ...originalEnv, MOCK_SCRAPE: '1' };
    vi.mocked(database.saveAd).mockResolvedValue('inserted');
    vi.mocked(database.getScrapeCheckpoint).mockResolvedValue(null);
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.unstubAllGlobals();
  });

  it('počítadla odpovídají unikátním inzerátům (dedupe napříč dotazy)', async () => {
    const result = await scrapeAllBrands(
      SELECTORS,
      { stopOnKnownAd: false, maxAdsPerTypePerBrand: 2 },
      ['Apple', 'Samsung']
    );

    // 2 značky × 2 nabídky; poptávky: 3 klíčová slova, ale stejné mock URL
    // se deduplikují na 2 na značku.
    expect(result.data.nabidkaCount).toBe(4);
    expect(result.data.poptavkaCount).toBe(4);
    expect(result.data.savedNabidkaCount).toBe(4);
    expect(result.data.savedPoptavkaCount).toBe(4);
    expect(result.data.updatedNabidkaCount).toBe(0);
    expect(result.data.skippedDuplicateCount).toBeGreaterThan(0);
    expect(result.message).toContain('4 nabídek a 4 poptávek');
  });

  it('respects maxAdsPerTypePerBrand limit in mock mode', async () => {
    const result = await scrapeAllBrands(
      SELECTORS,
      { stopOnKnownAd: false, maxAdsPerTypePerBrand: 1 },
      ['Google']
    );
    expect(result.data.nabidkaCount).toBe(1);
    expect(result.data.poptavkaCount).toBe(1);
  });

  it('aktualizované záznamy se počítají zvlášť od nových', async () => {
    vi.mocked(database.saveAd).mockResolvedValue('updated');
    const result = await scrapeAllBrands(
      SELECTORS,
      { stopOnKnownAd: false, maxAdsPerTypePerBrand: 1 },
      ['Google']
    );
    expect(result.data.savedNabidkaCount).toBe(0);
    expect(result.data.updatedNabidkaCount).toBe(1);
    expect(result.data.updatedPoptavkaCount).toBe(1);
  });

  it('parsuje výpis: obrázek z obalu, lokalita s PSČ, typ podle obsahu', async () => {
    process.env = { ...originalEnv };
    delete process.env.MOCK_SCRAPE;

    const today = new Date();
    const dateStr = `- [${today.getDate()}.${today.getMonth() + 1}. ${today.getFullYear()}]`;
    const html = `
      <div class="inzeraty inzeratyflex">
        <div class="obrazek"><img src="/img/nokia1662.jpg"></div>
        <h2 class="nadpis"><a href="/inzerat/1/nokia-1662.php">Nokia 1662 Classic funkční</a></h2>
        <div class="popis">Plně funkční, baterie drží.</div>
        <div class="inzeratycena">399 Kč</div>
        <div class="inzeratylok">Praha 6160 00</div>
        <div class="velikost10">${dateStr}</div>
      </div>
      <div class="inzeraty inzeratyflex">
        <div class="obrazek"><img data-src="https://mobil.bazos.cz/img/iphone.jpg"></div>
        <h2 class="nadpis"><a href="/inzerat/2/koupim-iphone.php">Koupím iPhone 13 Pro</a></h2>
        <div class="popis">Hledám v top stavu.</div>
        <div class="inzeratycena">15 000 Kč</div>
        <div class="inzeratylok">Benešov256 01</div>
        <div class="velikost10">${dateStr}</div>
      </div>`;

    const axios = (await import('axios')).default;
    const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: html } as any);

    try {
      // Poptávkový dotaz, ale první inzerát je nabídka a druhý poptávka.
      const result = await scrapeUrl(
        'https://mobil.bazos.cz/nokia/?hledat=koupim',
        'Nokia',
        'poptavka',
        SELECTORS,
        { stopOnKnownAd: false, maxAdsPerTypePerBrand: 50 },
      );

      expect(result.ads).toHaveLength(2);
      expect(result.loadedByType).toEqual({ nabidka: 1, poptavka: 1 });
      expect(result.ads[0].ad_type).toBe('nabidka');
      expect(result.ads[0].image_url).toBe('https://mobil.bazos.cz/img/nokia1662.jpg');
      expect(result.ads[0].location).toBe('Praha 6, 160 00');
      expect(result.ads[1].ad_type).toBe('poptavka');
      expect(result.ads[1].image_url).toBe('https://mobil.bazos.cz/img/iphone.jpg');
      expect(result.ads[1].location).toBe('Benešov, 256 01');
      expect(result.checkpointCandidate?.url).toContain('/inzerat/1/');
    } finally {
      getSpy.mockRestore();
    }
  });

  it('extractImageUrl zvládne img i obal a ignoruje data URI', () => {
    const $ = cheerio.load(
      '<div class="inzeraty"><span class="obrazek"><img src="data:image/gif;base64,xx"></span></div>' +
      '<div class="inzeraty"><img class="obrazek" src="/a.jpg"></div>'
    );
    const items = $('.inzeraty').get();
    expect(extractImageUrl($, items[0], SELECTORS, 'https://mobil.bazos.cz')).toBe('');
    expect(extractImageUrl($, items[1], SELECTORS, 'https://mobil.bazos.cz')).toBe('https://mobil.bazos.cz/a.jpg');
  });

  it('fullRescan ignoruje checkpoint, inkrementální režim na něm končí', async () => {
    process.env = { ...originalEnv };
    delete process.env.MOCK_SCRAPE;
    const today = new Date();
    const dateStr = `- [${today.getDate()}.${today.getMonth() + 1}. ${today.getFullYear()}]`;
    const html = `
      <div class="inzeraty inzeratyflex">
        <div class="obrazek"><img src="/img/a.jpg"></div>
        <h2 class="nadpis"><a href="/inzerat/1/a.php">iPhone 13 Pro 128GB</a></h2>
        <div class="popis">Top stav.</div>
        <div class="inzeratycena">10 000 Kč</div>
        <div class="inzeratylok">Praha 6160 00</div>
        <div class="velikost10">${dateStr}</div>
      </div>`;
    const axios = (await import('axios')).default;
    const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: html } as any);
    vi.mocked(database.getScrapeCheckpoint).mockResolvedValue({
      lastSeenUrl: 'https://mobil.bazos.cz/inzerat/1/a.php',
      lastSeenDate: dateStr,
    } as any);
    try {
      const incremental = await scrapeUrl(
        'https://mobil.bazos.cz/apple/', 'Apple', 'nabidka', SELECTORS,
        { stopOnKnownAd: true, maxAdsPerTypePerBrand: 50 },
      );
      expect(incremental.ads).toHaveLength(0);

      const full = await scrapeUrl(
        'https://mobil.bazos.cz/apple/', 'Apple', 'nabidka', SELECTORS,
        { stopOnKnownAd: true, maxAdsPerTypePerBrand: 50, fullRescan: true },
      );
      expect(full.ads).toHaveLength(1);
      expect(full.ads[0].image_url).toBe('https://mobil.bazos.cz/img/a.jpg');
      // Checkpoint se po full běhu aktualizuje stejně jako po inkrementálním.
      expect(database.updateScrapeCheckpoint).toHaveBeenCalledWith(
        'Apple', 'nabidka', 'https://mobil.bazos.cz/inzerat/1/a.php', dateStr,
      );
    } finally {
      getSpy.mockRestore();
    }
  });

  it('inkrementální režim nepreskakuje nový inzerát z téhož dne jako checkpoint', async () => {
    process.env = { ...originalEnv };
    delete process.env.MOCK_SCRAPE;
    const today = new Date();
    const dateStr = `- [${today.getDate()}.${today.getMonth() + 1}. ${today.getFullYear()}]`;
    const html = `
      <div class="inzeraty inzeratyflex">
        <h2 class="nadpis"><a href="/inzerat/2/novy.php">Galaxy S26 Ultra 256GB</a></h2>
        <div class="popis">Top stav.</div>
        <div class="inzeratycena">19 000 Kč</div>
        <div class="inzeratylok">Sokolov 357 35</div>
        <div class="velikost10">${dateStr}</div>
      </div>`;
    const axios = (await import('axios')).default;
    const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: html } as any);
    // Checkpoint z ranního běhu téhož dne, jiný (starší) inzerát.
    vi.mocked(database.getScrapeCheckpoint).mockResolvedValue({
      lastSeenUrl: 'https://mobil.bazos.cz/inzerat/1/stary.php',
      lastSeenDate: dateStr,
    } as any);
    try {
      const result = await scrapeUrl(
        'https://mobil.bazos.cz/samsung/', 'Samsung', 'nabidka', SELECTORS,
        { stopOnKnownAd: true, maxAdsPerTypePerBrand: 100 },
      );
      expect(result.ads).toHaveLength(1);
      expect(result.ads[0].title).toContain('S26 Ultra');
    } finally {
      getSpy.mockRestore();
    }
  });

  it('nový inzerát za checkpoint URL se nepreskakuje (řazení TOP/relevance)', async () => {
    process.env = { ...originalEnv };
    delete process.env.MOCK_SCRAPE;
    const today = new Date();
    const dateStr = `- [${today.getDate()}.${today.getMonth() + 1}. ${today.getFullYear()}]`;
    const item = (id: number, title: string) => `
      <div class="inzeraty inzeratyflex">
        <h2 class="nadpis"><a href="/inzerat/${id}/x.php">${title}</a></h2>
        <div class="popis">Top stav.</div>
        <div class="inzeratycena">19 000 Kč</div>
        <div class="inzeratylok">Sokolov 357 35</div>
        <div class="velikost10">${dateStr}</div>
      </div>`;
    const html = item(1, 'Galaxy S26 Ultra známý') + item(2, 'Galaxy S26 Ultra nový');
    const axios = (await import('axios')).default;
    const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: html } as any);
    vi.mocked(database.getScrapeCheckpoint).mockResolvedValue({
      lastSeenUrl: 'https://mobil.bazos.cz/inzerat/1/x.php',
      lastSeenDate: dateStr,
    } as any);
    try {
      const result = await scrapeUrl(
        'https://mobil.bazos.cz/samsung/', 'Samsung', 'nabidka', SELECTORS,
        { stopOnKnownAd: true, maxAdsPerTypePerBrand: 100 },
      );
      expect(result.ads).toHaveLength(1);
      expect(result.ads[0].title).toContain('nový');
    } finally {
      getSpy.mockRestore();
    }
  });

  it('MOCK_SCRAPE se v produkci ignoruje', async () => {
    expect(isMockScrapeEnabled({ MOCK_SCRAPE: '1', NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe(false);
    expect(isMockScrapeEnabled({ MOCK_SCRAPE: '1', NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(true);
    expect(isMockScrapeEnabled({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(false);

    process.env = { ...originalEnv, MOCK_SCRAPE: '1', NODE_ENV: 'production' };
    const axios = (await import('axios')).default;
    const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: '<html><body></body></html>' } as any);
    try {
      const result = await scrapeUrl(
        'https://mobil.bazos.cz/apple/', 'Apple', 'nabidka', SELECTORS,
        { stopOnKnownAd: false, maxAdsPerTypePerBrand: 3 },
      );
      // Žádné mock.local inzeráty — běžel skutečný (mockovaný HTTP) scraping prázdné stránky.
      expect(result.ads).toHaveLength(0);
      expect(database.saveAd).not.toHaveBeenCalled();
    } finally {
      getSpy.mockRestore();
    }
  });

  it('scrapeAllBrands hlásí fullRescan v souhrnu', async () => {
    const result = await scrapeAllBrands(
      SELECTORS,
      { stopOnKnownAd: true, maxAdsPerTypePerBrand: 1, fullRescan: true },
      ['Google'],
    );
    expect(result.data.fullRescan).toBe(true);
    expect(result.data.nabidkaCount).toBe(1);
  });
});
