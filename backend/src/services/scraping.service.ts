/**
 * Scraping Service - Orchestrace scrapingu
 * 
 * Poskytuje hlavní scraping logiku s:
 * - Multi-brand scraping
 * - Nabídky a poptávky
 * - Inkrementální scraping s checkpointy
 * - Deduplikace inzerátů
 * - Ukládání do databáze
 */

import { randomUUID } from 'crypto';
import * as cheerio from 'cheerio';
import axios from 'axios';
import { saveAd, getScrapeCheckpoint, updateScrapeCheckpoint } from '../database.js';
import { pushRuntimeLog } from '../utils/logger.js';
import { classifyAdType, normalizeLocation, type AdType } from '../utils/ad-classification.js';
import { RobotsDisallowedError, parseRetryAfterMs, MAX_RETRY_AFTER_MS } from '../scrapers/source-guard.js';
import { sharedSourceGuard, resetSourceGuardForTests } from '../scrapers/shared-source-guard.js';

// Sdílený SourceGuard (INZ-02): tutéž instanci používá i BaseScraper
// (multi-platform cesta), jinak by limity platily jen pro jednu cestu.
const sourceGuard = sharedSourceGuard;

/** Reset SourceGuardu pro testy (cache/robots/throttle jsou sdílené mezi testy). */
export { resetSourceGuardForTests };

/**
 * Mock režim scrapingu (MOCK_SCRAPE=1) vytváří testovací inzeráty
 * mock.local místo skutečného Bazoše. Slouží jen testům/vývoji:
 * v produkci (NODE_ENV=production) se ignoruje, aby se nedal zapnout
 * omylem a neznečistil ostrá data.
 */
export const isMockScrapeEnabled = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.MOCK_SCRAPE === '1' && env.NODE_ENV !== 'production';

export interface ScrapingOptions {
  stopOnKnownAd: boolean;
  maxAdsPerTypePerBrand: number;
  /**
   * Plný rescan: ignoruje checkpointy (a stáří inzerátů) a projde všechny
   * stránky jako první běh — doplní obrázky a překlasifikuje všechny
   * inzeráty. Výchozí false = inkrementální režim. Checkpointy se po
   * full běhu aktualizují stejně jako po inkrementálním.
   */
  fullRescan?: boolean;
}

export interface ScrapingResult {
  ads: any[];
  /** Nově vložené záznamy (insert). */
  savedAdsCount: number;
  /** Aktualizované existující záznamy. */
  updatedAdsCount: number;
  /** Duplicity v rámci jednoho běhu, přeskočené bez uložení. */
  skippedDuplicateCount: number;
  insertedByType: Record<AdType, number>;
  updatedByType: Record<AdType, number>;
  loadedByType: Record<AdType, number>;
  /** První viděný inzerát stránky pro checkpoint (i když se nic neuložilo). */
  checkpointCandidate: { url: string | null; date: string | null } | null;
}

export interface ScrapingSummary {
  /** Unikátní načtené inzeráty podle finální klasifikace. */
  nabidkaCount: number;
  poptavkaCount: number;
  /** Nově vložené do DB podle finální klasifikace. */
  savedNabidkaCount: number;
  savedPoptavkaCount: number;
  /** Aktualizované existující záznamy podle finální klasifikace. */
  updatedNabidkaCount: number;
  updatedPoptavkaCount: number;
  /** Duplicity přeskočené v rámci běhu (stejný inzerát z více dotazů/značek). */
  skippedDuplicateCount: number;
  /** true = běh byl plný rescan bez checkpointů. */
  fullRescan: boolean;
}

/**
 * Hlavní scraping orchestrace pro všechny brandy
 */
export const scrapeAllBrands = async (
  selectors: any,
  options: ScrapingOptions,
  brands: string[] = DEFAULT_BRANDS
): Promise<{
  message: string;
  data: ScrapingSummary;
}> => {
  const fullRescan = options.fullRescan === true;
  const effectiveOptions = {
    stopOnKnownAd: fullRescan ? false : options.stopOnKnownAd !== false,
    maxAdsPerTypePerBrand: Math.max(1, Math.min(500, Number(options.maxAdsPerTypePerBrand || 100))),
    fullRescan,
  };

  pushRuntimeLog(
    `Nastavení scrapování: režim=${fullRescan ? 'plný rescan (bez checkpointů)' : 'inkrementální'}, stopOnKnownAd=${effectiveOptions.stopOnKnownAd}, maxAdsPerTypePerBrand=${effectiveOptions.maxAdsPerTypePerBrand}`,
    'system'
  );

  const summary: ScrapingSummary = {
    nabidkaCount: 0,
    poptavkaCount: 0,
    savedNabidkaCount: 0,
    savedPoptavkaCount: 0,
    updatedNabidkaCount: 0,
    updatedPoptavkaCount: 0,
    skippedDuplicateCount: 0,
    fullRescan,
  };
  // Dedupe napříč celým během: stejný inzerát se najde v kategorii značky,
  // v „Ostatní“ i ve více poptávkových dotazech — počítá a ukládá se jednou.
  const seenUrls = new Set<string>();

  const aggregate = (result: ScrapingResult) => {
    summary.nabidkaCount += result.loadedByType.nabidka;
    summary.poptavkaCount += result.loadedByType.poptavka;
    summary.savedNabidkaCount += result.insertedByType.nabidka;
    summary.savedPoptavkaCount += result.insertedByType.poptavka;
    summary.updatedNabidkaCount += result.updatedByType.nabidka;
    summary.updatedPoptavkaCount += result.updatedByType.poptavka;
    summary.skippedDuplicateCount += result.skippedDuplicateCount;
  };

  for (const brand of brands) {
    pushRuntimeLog(`Scrapuji inzeráty pro ${brand}`, 'system');
    const brandUrlSegment = getBrandSegment(brand);
    const brandBefore = { ...summary };

    // 1. Scrapování nabídek (typ se určuje podle obsahu, ne dotazu)
    pushRuntimeLog(`  Scrapuji nabídky pro ${brand}`, 'info');
    const offerUrl = getBazosBrandUrls(brand, brandUrlSegment, 'nabidka')[0] ||
                     `https://mobil.bazos.cz/${brandUrlSegment}/`;
    const offerResult = await scrapeUrl(offerUrl, brand, 'nabidka', selectors, effectiveOptions, { seenUrls });
    aggregate(offerResult);

    // 2. Scrapování poptávek — jeden dotaz na klíčové slovo, stránkování
    //    řeší scrapeUrl přes odkaz „Další“. Checkpoint se aktualizuje jednou
    //    za značku+typ z nejnovějšího kandidáta, ne po každém dotazu.
    pushRuntimeLog(`  Scrapuji poptávky pro ${brand}`, 'info');
    const demandUrls = getBazosBrandUrls(brand, brandUrlSegment, 'poptavka');
    let checkpointCandidate: { url: string | null; date: string | null } | null = null;

    for (let i = 0; i < demandUrls.length; i++) {
      const demandUrl = demandUrls[i] ?? '';
      if (!demandUrl) continue;

      const keyword = ['koupím', 'sháním', 'hledám'][i] || 'koupím';
      pushRuntimeLog(`    Hledám poptávky s klíčovým slovem: "${keyword}"`, 'info');

      const demandResult = await scrapeUrl(demandUrl, brand, 'poptavka', selectors, {
        ...effectiveOptions,
        stopOnKnownAd: false,
      }, { seenUrls, updateCheckpoint: false });
      aggregate(demandResult);

      if (!checkpointCandidate && demandResult.checkpointCandidate) {
        checkpointCandidate = demandResult.checkpointCandidate;
      }
      if (demandResult.ads.length > 0) {
        pushRuntimeLog(`    Nalezeno ${demandResult.ads.length} inzerátů pro "${keyword}"`, 'success');
      }
    }

    // Checkpoint je klíčovaný vyhledávací kategorií (brand), ne značkou
    // inzerátu — kategorie Huawei na Bazoši obsahuje i Honor inzeráty,
    // takže checkpoint Huawei může ukazovat na Honor inzerát. To je správně
    // pro inkrementální scraping; značka inzerátu se ukládá zvlášť.
    // Zakládá se i tehdy, když poptávkový dotaz nenašel žádnou poptávku
    // (dřív pro Google/Huawei/Ostatní chyběl úplně).
    if (checkpointCandidate && (checkpointCandidate.url || checkpointCandidate.date)) {
      await updateScrapeCheckpoint(brand, 'poptavka', checkpointCandidate.url, checkpointCandidate.date);
    }

    pushRuntimeLog(
      `  Výsledek pro ${brand}: Nabídky=${summary.nabidkaCount - brandBefore.nabidkaCount} ` +
      `(nové: ${summary.savedNabidkaCount - brandBefore.savedNabidkaCount}, aktualizované: ${summary.updatedNabidkaCount - brandBefore.updatedNabidkaCount}), ` +
      `Poptávky=${summary.poptavkaCount - brandBefore.poptavkaCount} ` +
      `(nové: ${summary.savedPoptavkaCount - brandBefore.savedPoptavkaCount}, aktualizované: ${summary.updatedPoptavkaCount - brandBefore.updatedPoptavkaCount})`,
      'success'
    );
  }

  const totalLoaded = summary.nabidkaCount + summary.poptavkaCount;
  const totalInserted = summary.savedNabidkaCount + summary.savedPoptavkaCount;
  const totalUpdated = summary.updatedNabidkaCount + summary.updatedPoptavkaCount;
  const message =
    `Scrapování dokončeno! Načteno ${summary.nabidkaCount} nabídek a ${summary.poptavkaCount} poptávek ` +
    `(celkem ${totalLoaded} unikátních); do DB nově uloženo ${totalInserted}, aktualizováno ${totalUpdated}, ` +
    `duplicit přeskočeno ${summary.skippedDuplicateCount}.`;

  return { message, data: summary };
};

/**
 * Scrapuje jednu stránku s inzeráty
 */
export interface ScrapeUrlInternalOptions {
  /** Sdílená množina URL napříč během pro dedupe. */
  seenUrls?: Set<string>;
  /** false = checkpoint aktualizuje volající (jednou za značku+typ). */
  updateCheckpoint?: boolean;
}

const emptyTypeCounts = (): Record<AdType, number> => ({ nabidka: 0, poptavka: 0 });

export const scrapeUrl = async (
  url: string,
  brand: string,
  adType: string,
  selectors: any,
  options?: ScrapingOptions,
  internal?: ScrapeUrlInternalOptions
): Promise<ScrapingResult> => {
  const searchType: AdType = adType === 'poptavka' ? 'poptavka' : 'nabidka';
  const twoMonthsAgo = new Date();
  twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);

  const scrapedAds: any[] = [];
  const insertedByType = emptyTypeCounts();
  const updatedByType = emptyTypeCounts();
  const loadedByType = emptyTypeCounts();
  let skippedDuplicateCount = 0;
  const seenUrls = internal?.seenUrls ?? new Set<string>();

  const finish = (checkpointCandidate: { url: string | null; date: string | null } | null): ScrapingResult => ({
    ads: scrapedAds,
    savedAdsCount: insertedByType.nabidka + insertedByType.poptavka,
    updatedAdsCount: updatedByType.nabidka + updatedByType.poptavka,
    skippedDuplicateCount,
    insertedByType,
    updatedByType,
    loadedByType,
    checkpointCandidate,
  });

  const recordOutcome = (finalType: AdType, outcome: string) => {
    loadedByType[finalType] += 1;
    if (outcome === 'updated') updatedByType[finalType] += 1;
    else insertedByType[finalType] += 1;
  };

  let currentPageUrl = url;
  let hasNextPage = true;
  let pagesScraped = 0;

  const checkpoint = await getScrapeCheckpoint(brand, adType);
  const checkpointDate = checkpoint?.lastSeenDate ? parseDate(checkpoint.lastSeenDate) : null;
  let latestSeenUrl: string | null = null;
  let latestSeenDate: string | null = null;
  const fullRescan = options?.fullRescan === true;
  const stopOnKnownAd = fullRescan ? false : options?.stopOnKnownAd !== false;
  const maxAdsPerTypePerBrand = Math.max(1, Math.min(500, Number(options?.maxAdsPerTypePerBrand || 100)));

  // Mock mode pro testování (v produkci se MOCK_SCRAPE ignoruje)
  if (process.env.MOCK_SCRAPE === '1' && process.env.NODE_ENV === 'production') {
    pushRuntimeLog('MOCK_SCRAPE=1 v produkci ignorováno — běží skutečný scraping.', 'system');
  }
  if (isMockScrapeEnabled()) {
    for (let i = 0; i < Math.min(maxAdsPerTypePerBrand, 3); i++) {
      const mockUrl = `https://mock.local/${adType}/${brand.toLowerCase()}/${i + 1}`;
      if (seenUrls.has(mockUrl)) {
        skippedDuplicateCount += 1;
        continue;
      }
      seenUrls.add(mockUrl);
      const ad = {
        id: mockUrl,
        title: searchType === 'poptavka' ? `Koupím ${brand} test ${i + 1}` : `${brand} test nabídka ${i + 1}`,
        price: `${2000 + (i * 100)} Kč`,
        link: mockUrl,
        date_posted: 'Dnes',
        brand,
        ad_type: searchType,
        scraped_at: new Date().toISOString(),
        description: `Testovací inzerát ${adType}`,
        location: 'Praha',
      };
      const outcome = await saveAd(ad);
      recordOutcome(searchType, outcome);
      scrapedAds.push(ad);
    }

    pushRuntimeLog(`MOCK režim: vytvořeno ${scrapedAds.length} inzerátů pro ${brand} (${adType}).`, 'system');
    return finish(scrapedAds[0] ? { url: scrapedAds[0].link, date: 'Dnes' } : null);
  }

  pushRuntimeLog(`Spouštím scrapování pro ${brand} (${adType}) na ${url}`, 'system');

  // Staré / už viděné inzeráty se přeskakují; ukončení až po sérii za sebou
  // (TOP inzeráty a relevance řazení poptávek můžou starý inzerát dát dopředu,
  // dřív to ukončilo celý scrape a checkpoint vůbec nevznikl).
  let consecutiveStale = 0;
  const MAX_CONSECUTIVE_STALE = 20;

  while (scrapedAds.length < maxAdsPerTypePerBrand && hasNextPage && pagesScraped < 50) {
    pushRuntimeLog(`Scrapuji stránku: ${currentPageUrl}`);
    pagesScraped++;

    try {
      const response = await fetchPageWithRetry(currentPageUrl);
      const $ = cheerio.load(response.data);
      const urlObject = new URL(currentPageUrl);
      const baseUrl = urlObject.origin;

      const items = $(selectors.item);
      if (items.length === 0) {
        pushRuntimeLog('Na stránce nebyly nalezeny žádné inzeráty. Ukončuji.', 'system');
        break;
      }

      let shouldStop = false;
      for (const element of items.get()) {
        const adDateStr = $(element).find(selectors.date).text().trim();
        const adDate = parseDate(adDateStr);
        const link = $(element).find(selectors.link).attr('href');
        const fullLink = link && !link.startsWith('http') ? `${baseUrl}${link}` : link;

        // Checkpoint kandidát = první inzerát výpisu, i kdyby se přeskočil.
        if (!latestSeenUrl && fullLink) {
          latestSeenUrl = fullLink;
          latestSeenDate = adDateStr || null;
        }

        if (stopOnKnownAd && fullLink && checkpoint?.lastSeenUrl && fullLink === checkpoint.lastSeenUrl) {
          // Checkpoint URL není konec výpisu: Bazoš řadí TOP/relevanci, takže
          // nový inzerát může být až za známým. Známý inzerát proto jen
          // přeskočíme a počítáme do série starých (MAX_CONSECUTIVE_STALE);
          // dřívější okamžité ukončení zahazovalo nové inzeráty za checkpointem.
          consecutiveStale += 1;
          if (consecutiveStale >= MAX_CONSECUTIVE_STALE) {
            pushRuntimeLog(`Série ${MAX_CONSECUTIVE_STALE} starých/známých inzerátů (checkpoint). Ukončuji.`, 'system');
            shouldStop = true;
            break;
          }
          continue;
        }

        // Checkpoint datum má jen denní přesnost: inzerát z téhož dne jako
        // checkpoint může být nový (přidaný po předchozím běhu), takže se
        // nesmí přeskočit. Zastaví nás až checkpoint URL výše, série starších
        // inzerátů níže, nebo limit. Dřívější <= zahazovalo všechny nové
        // inzeráty přidané tentýž den po prvním scrape.
        const isStale =
          (!fullRescan && adDate !== null && adDate < twoMonthsAgo) ||
          (stopOnKnownAd && checkpointDate !== null && adDate !== null && adDate < checkpointDate);
        if (isStale) {
          consecutiveStale += 1;
          if (consecutiveStale >= MAX_CONSECUTIVE_STALE) {
            pushRuntimeLog(`Série ${MAX_CONSECUTIVE_STALE} starých/známých inzerátů (${adDateStr}). Ukončuji.`, 'system');
            shouldStop = true;
            break;
          }
          continue;
        }
        consecutiveStale = 0;

        if (fullLink && seenUrls.has(fullLink)) {
          skippedDuplicateCount += 1;
          continue;
        }
        if (fullLink) seenUrls.add(fullLink);

        const adTitle = $(element).find(selectors.title).text().trim();
        const adDescription = $(element).find(selectors.description).text().trim();

        // Typ podle obsahu, ne podle dotazu (audit 2026-12-21).
        const finalAdType = classifyAdType(adTitle, adDescription, searchType);
        const extractedBrand = extractBrandFromTitle(adTitle);
        const adId = fullLink || randomUUID();

        const ad = {
          id: adId,
          title: adTitle,
          price: $(element).find(selectors.price).text().trim(),
          link: fullLink,
          date_posted: adDateStr,
          posted_at: adDate ? adDate.toISOString() : undefined,
          brand: extractedBrand,
          ad_type: finalAdType,
          scraped_at: new Date().toISOString(),
          description: adDescription,
          location: normalizeLocation($(element).find(selectors.location).text().trim()),
          image_url: extractImageUrl($, element, selectors, baseUrl),
        };

        try {
          const outcome = await saveAd(ad);
          recordOutcome(finalAdType, outcome);
        } catch (err) {
          console.error(`Failed to save ad ${ad.title}:`, err);
          loadedByType[finalAdType] += 1;
        }

        scrapedAds.push(ad);

        if (scrapedAds.length >= maxAdsPerTypePerBrand) {
          pushRuntimeLog(`Dosažen nastavený limit inzerátů (${maxAdsPerTypePerBrand}). Ukončuji.`, 'system');
          shouldStop = true;
          break;
        }
      }

      if (shouldStop) break;

      const nextPageLink = $('a:contains("Další")').attr('href');
      if (nextPageLink) {
        currentPageUrl = new URL(nextPageLink, baseUrl).href;
      } else {
        hasNextPage = false;
        pushRuntimeLog('Nebyl nalezen odkaz na další stránku. Ukončuji.', 'system');
      }
    } catch (error) {
      console.error(`Scraping failed completely for ${currentPageUrl} after retries. Preskakuji stránku.`);
      break;
    }
  }

  const checkpointCandidate =
    latestSeenUrl || latestSeenDate ? { url: latestSeenUrl, date: latestSeenDate } : null;
  if (checkpointCandidate && internal?.updateCheckpoint !== false) {
    await updateScrapeCheckpoint(brand, adType, latestSeenUrl, latestSeenDate);
  }

  const inserted = insertedByType.nabidka + insertedByType.poptavka;
  const updated = updatedByType.nabidka + updatedByType.poptavka;
  pushRuntimeLog(
    `Úspěšně načteno ${scrapedAds.length} unikátních inzerátů (${inserted} nových, ${updated} aktualizovaných, ${skippedDuplicateCount} duplicit).`,
    'success'
  );
  return finish(checkpointCandidate);
};

/**
 * URL náhledu z výpisu. Selektor může mířit na <img> i na obalový prvek
 * (.obrazek) — dřív se četl jen src selektoru a image_url bylo vždy prázdné.
 */
export const extractImageUrl = ($: any, element: any, selectors: any, baseUrl: string): string => {
  const candidates: Array<string | undefined> = [];
  if (selectors?.image) {
    const $img = $(element).find(selectors.image).first();
    candidates.push($img.attr('src'), $img.attr('data-src'), $img.find('img').first().attr('src'), $img.find('img').first().attr('data-src'));
  }
  const $anyImg = $(element).find('img').first();
  candidates.push($anyImg.attr('src'), $anyImg.attr('data-src'));

  for (const candidate of candidates) {
    const src = (candidate || '').trim();
    if (!src || src.startsWith('data:')) continue;
    try {
      return new URL(src, baseUrl).href;
    } catch {
      continue;
    }
  }
  return '';
};

// ========================================
// Helper funkce
// ========================================

const DEFAULT_BRANDS = [
  // Značky které mají vlastní kategorii na Bazos.cz
  'Apple',
  'Samsung',
  'Google',
  'Huawei',
  'Motorola',
  'Nokia',
  'Realme',
  'Sony',
  'Xiaomi',
  'Ostatní',  // Všechny ostatní značky (OnePlus, Honor, Oppo, atd.)
];

const getBrandSegment = (brand: string): string => {
  let segment = brand.toLowerCase().replace(/ /g, '-');
  
  // Speciální případy pro Bazos.cz URL segmenty
  if (brand === 'Sony') {
    segment = 'ericsson';  // Sony Ericsson sekce
  } else if (brand === 'Ostatní') {
    segment = 'mobily';  // Všechny ostatní značky
  }
  
  return segment;
};

const getBazosBrandUrls = (
  brand: string,
  brandSegment: string,
  adType: 'nabidka' | 'poptavka'
): string[] => {
  if (adType === 'nabidka') {
    return buildBazosPageUrls(`https://mobil.bazos.cz/${brandSegment}/`);
  }

  // Poptávky - používáme vyhledávání s klíčovými slovy pro koupě
  // Používáme slova BEZ diakritiky pro lepší výsledky hledání
  const demandKeywords = ['koupim', 'shanim', 'hledam'];
  const urls: string[] = [];

  // Jen první stránka na klíčové slovo — další stránky prochází scrapeUrl
  // přes odkaz „Další“. Dřív se každá stránka spouštěla jako samostatný
  // scrape (18 běhů na značku), což přepisovalo checkpoint a nafukovalo počty.
  for (const keyword of demandKeywords) {
    urls.push(
      `https://mobil.bazos.cz/${brandSegment}/?hledat=${encodeURIComponent(keyword)}&rubriky=mobil&hlokalita=&humkreis=25&cenaod=&cenado=&Submit=Hledat&order=&crp=&kitx=ano`
    );
  }

  return urls;
};

const buildBazosPageUrls = (baseUrl: string): string[] => {
  const urls = [baseUrl];

  for (let page = 20; page <= 100; page += 20) {
    urls.push(`${baseUrl.replace(/\/$/, '')}/${page}/`);
  }

  return urls;
};

/**
 * Extrakce značky z titulku inzerátu
 * Používá se pro inzeráty z kategorie "Ostatní" (mobily)
 */
export const extractBrandFromTitle = (title: string): string => {
  const normalizedTitle = title.toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  // Seznam značek k detekci (včetně těch které nemají vlastní kategorii)
  const brandPatterns = [
    { pattern: /\boppo\b/i, brand: 'Oppo' },
    { pattern: /\boneplus\b/i, brand: 'OnePlus' },
    { pattern: /\bhonor\b/i, brand: 'Honor' },
    { pattern: /\bnothing\b/i, brand: 'Nothing' },
    { pattern: /\bfairphone\b/i, brand: 'Fairphone' },
    { pattern: /\basus\b/i, brand: 'Asus' },
    { pattern: /\bblackview\b/i, brand: 'Blackview' },
    { pattern: /\bulefone\b/i, brand: 'Ulefone' },
    { pattern: /\bdoogee\b/i, brand: 'Doogee' },
    { pattern: /\brealme\b/i, brand: 'Realme' },
    { pattern: /\bxiaomi\b|\bredmi\b|\bpoco\b/i, brand: 'Xiaomi' },
    { pattern: /\bhuawei\b/i, brand: 'Huawei' },
    { pattern: /\bsamsung\b|\bgalaxy\b/i, brand: 'Samsung' },
    { pattern: /\bapple\b|\biphone\b/i, brand: 'Apple' },
    { pattern: /\bgoogle\b|\bpixel\b/i, brand: 'Google' },
    { pattern: /\bmotorola\b|\bmoto\b/i, brand: 'Motorola' },
    { pattern: /\bnokia\b/i, brand: 'Nokia' },
    { pattern: /\bsony\b|\bxperia\b/i, brand: 'Sony' },
  ];

  for (const { pattern, brand } of brandPatterns) {
    if (pattern.test(normalizedTitle)) {
      return brand;
    }
  }

  return 'Ostatní';  // Neznámá značka
};

const parseDate = (dateStr: string): Date | null => {
  if (!dateStr) return null;

  const now = new Date();
  const str = dateStr.toLowerCase().trim();

  if (str.includes('dnes') || str.includes('today')) {
    return now;
  }

  if (str.includes('včera') || str.includes('yesterday')) {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return yesterday;
  }

  // Pro formát Bazos: "[25.1. 2026]" nebo "- [25.1. 2026]" nebo "25.1. 2026"
  const dateMatch = str.match(/(\d+)\.(\d+)\.\s*(\d{4})/);
  if (dateMatch?.[1] && dateMatch?.[2] && dateMatch?.[3]) {
    const day = parseInt(dateMatch[1], 10);
    const month = parseInt(dateMatch[2], 10) - 1; // 0-indexed month
    const year = parseInt(dateMatch[3], 10);
    
    // Nastavit čas na půlnoc, abychom se vyhnuli problémům s časovými pásmy během dne
    return new Date(year, month, day, 12, 0, 0);
  }

  if (str.includes('před')) {
    const match = str.match(/před\s+(\d+)\s*(dny|dnem|dny|týdny|týdnem|hodinami|hodinou)/);
    if (match?.[1] && match?.[2]) {
      const value = parseInt(match[1], 10);
      const unit = match[2];
      
      if (unit.includes('hodin')) {
        const date = new Date(now);
        date.setHours(date.getHours() - value);
        return date;
      }
      
      if (unit.includes('týdn')) {
        const date = new Date(now);
        date.setDate(date.getDate() - value * 7);
        return date;
      }
      
      if (unit.includes('dn')) {
        const date = new Date(now);
        date.setDate(date.getDate() - value);
        return date;
      }
    }
  }

  const parsed = new Date(dateStr);
  if (!isNaN(parsed.getTime())) {
    return parsed;
  }

  return null;
};

const fetchPageWithRetry = async (
  url: string,
  retries: number = 3,
  backoffMs: number = 1000
): Promise<any> => {
  const userAgents = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
  ];

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const ua = userAgents[Math.floor(Math.random() * userAgents.length)]!;
      const data = await sourceGuard.fetchHtml(url, async () => {
        const response = await axios.get(url, {
          timeout: 15000,
          headers: {
            'User-Agent': ua,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'cs-CZ,cs;q=0.9,en;q=0.8',
          },
        });
        return String(response.data);
      });
      return { data };
    } catch (error: any) {
      if (error instanceof RobotsDisallowedError) throw error;
      if (error.response?.status === 429) {
        if (attempt >= retries) throw error;
        // Retry-After je v sekundách (nebo HTTP datum), ne v ms.
        const retryAfter = parseRetryAfterMs(error.response.headers['retry-after'], Date.now(), backoffMs * attempt * 2);
        if (retryAfter > MAX_RETRY_AFTER_MS) throw error;
        pushRuntimeLog(`Rate limit (429), čekám ${retryAfter}ms...`, 'system');
        await new Promise(resolve => setTimeout(resolve, retryAfter));
        continue;
      }

      if (error.response?.status >= 500) {
        if (attempt >= retries) throw error;
        const waitTime = backoffMs * Math.pow(2, attempt - 1);
        pushRuntimeLog(`Server error (${error.response.status}), retry za ${waitTime}ms...`, 'system');
        await new Promise(resolve => setTimeout(resolve, waitTime));
        continue;
      }

      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, backoffMs));
      }
    }
  }

  throw new Error(`Failed to fetch ${url} after ${retries} attempts`);
};
