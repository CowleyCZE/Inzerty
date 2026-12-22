/**
 * Matching Service - Porovnávání inzerátů a arbitráž
 * 
 * Poskytuje matching logiku s:
 * - AI embedding matching (PostgreSQL pgvector)
 * - Keyword-based matching
 * - Cosine similarity výpočty
 * - Opportunity score výpočty
 * - Filtrace podle blacklist/whitelist
 */

import {
  getAllAdsByType,
  saveMatch,
  saveMatchMeta,
  initDealState,
  getResolvedMatchKeys,
  getExistingMatches,
  markMatchStale,
  updateAdModelAi,
  updateAdEmbedding,
  usingPostgres,
  isPgVectorAvailable,
  getPgVectorSimilarities,
} from '../database.js';
import { pushRuntimeLog } from '../utils/logger.js';
import { ollamaManager, getAICacheKey, getCachedAIResponse, setCachedAIResponse } from '../utils/index.js';
import axios from 'axios';
import {
  classifyAdType,
  isAccessoryTitle,
  parseRealisticPrice,
  titlesModelCompatible,
  normalizeSimilarityScore,
  similarityToPercent,
} from '../utils/ad-classification.js';

export interface MatchResult {
  offer: any;
  demand: any;
  arbitrageScore: number;
  opportunityScore: number;
  realOpportunityScore: number;
  expectedNetProfit: number;
  locationScore: number;
  priceTrustScore: number;
  similarityScore: number;
}

export interface MatchingOptions {
  comparisonMethod?: 'auto' | 'ollama' | 'local-keyword';
  filterRules?: {
    blacklistTerms?: string[];
    whitelistModels?: string[];
    minPrice?: number | null;
    maxPrice?: number | null;
    minStorageGb?: number | null;
  };
  hideResolved?: boolean;
}

export interface MatchingSummary {
  totalMatches: number;
  /** Shody nově vzniklé při tomto porovnání. */
  newMatches: number;
  /** Existující shody přepočítané (similarity/profit) při tomto porovnání. */
  updatedMatches: number;
  /** Shody označené jako zastaralé (už nesplňují pravidla, status stale). */
  staleMatches: number;
  message: string;
  useAI: boolean;
}

let isMatchingActive = false;

/** Heuristický model z titulku pro local-keyword režim (bez AI nesmí být prázdný). */
export const extractModelHeuristicLocal = (title: string, _description = ''): string => {
  const generic = new Set(['koupím','koupim','hledám','hledam','sháním','shanim','prodám','prodam','nabízím','telefon','mobil','smartphone']);
  const tokens = String(title || '').split(/\s+/).filter((t) => t && !generic.has(t.toLowerCase()));
  return tokens.slice(0, 4).join(' ');
};

/**
 * Hlavní matching orchestrace
 */
export const findMatches = async (
  options: MatchingOptions = {}
): Promise<{
  message: string;
  data: MatchResult[];
  summary: MatchingSummary;
}> => {
  if (isMatchingActive) {
    throw new Error('Porovnávání již probíhá. Prosím počkejte na dokončení.');
  }

  try {
    isMatchingActive = true;
    const foundMatches: MatchResult[] = [];
    pushRuntimeLog('Porovnávání spuštěno.', 'system');
    const seenMatches = new Set<string>();

    // Reset cenové cache — globální proměnná by jinak obsahovala data z minulého běhu
    for (const key of Object.keys(offerPricesByBrand)) {
      delete offerPricesByBrand[key];
    }

    const comparisonMethod = options.comparisonMethod || 'auto';
    const filterRules = options.filterRules || {};
    const hideResolved = options.hideResolved !== false;
    const resolvedMatchKeys = hideResolved ? new Set(await getResolvedMatchKeys()) : new Set<string>();
    // Existující shody pro přepočet a označení zastaralých po porovnání.
    const existingMatches = typeof getExistingMatches === 'function' ? await getExistingMatches() : [];
    const foundMatchKeys = new Set<string>();
    let newMatches = 0;
    let updatedMatches = 0;

    // Zjistit zda použít AI
    let useAI = false;
    if (comparisonMethod === 'ollama') {
      useAI = await ollamaManager.checkStatus();
    } else if (comparisonMethod === 'auto') {
      useAI = await ollamaManager.checkStatus();
    }

    const rawOffers = await getAllAdsByType('nabidka');
    const rawDemands = await getAllAdsByType('poptavka');
    // Stará data můžou mít typ podle dotazu, ne obsahu (audit 2026-12-21) —
    // překlasifikovat a příslušenství do porovnání vůbec nepustit.
    const allOffers = rawOffers.filter(
      (ad: any) => classifyAdType(ad.title, ad.description || '', 'nabidka') === 'nabidka' && !isAccessoryTitle(ad.title)
    );
    const allDemands = rawDemands.filter(
      (ad: any) => classifyAdType(ad.title, ad.description || '', 'poptavka') === 'poptavka' && !isAccessoryTitle(ad.title)
    );
    if (allOffers.length !== rawOffers.length || allDemands.length !== rawDemands.length) {
      pushRuntimeLog(
        `Vyřazeno z porovnání: nabídek ${rawOffers.length - allOffers.length}, poptávek ${rawDemands.length - allDemands.length} (špatný typ / příslušenství).`,
        'system'
      );
    }

    pushRuntimeLog(
      `Načtená data pro porovnání: nabídky=${allOffers.length}, poptávky=${allDemands.length}`,
      'system'
    );

    // Naplnit cache cen podle brandu pro priceTrustScore
    for (const ad of allOffers) {
      const p = parsePrice(ad.price ?? '');
      if (p !== null && ad.brand) {
        if (!offerPricesByBrand[ad.brand as string]) offerPricesByBrand[ad.brand as string] = [];
        offerPricesByBrand[ad.brand as string].push(p);
      }
    }

    if (allOffers.length === 0 || allDemands.length === 0) {
      return {
        message: 'Porovnání dokončeno! V databázi není dostatek dat pro porovnání.',
        data: [],
        summary: {
          totalMatches: 0,
          newMatches: 0,
          updatedMatches: 0,
          staleMatches: 0,
          message: 'Nedostatek dat',
          useAI: false,
        },
      };
    }

    // Obohatit data o AI embeddingy
    const enrichedOffers = useAI
      ? await enrichWithAI(allOffers)
      : allOffers;
    const enrichedDemands = useAI
      ? await enrichWithAI(allDemands)
      : allDemands;

    const useDatabaseVectorSearch = useAI && usingPostgres() && isPgVectorAvailable();

    // Porovnání
    let processedDemands = 0;
    for (const demandAd of enrichedDemands) {
      processedDemands += 1;
      if (processedDemands % 50 === 0) {
        pushRuntimeLog(
          `Průběh porovnání: zpracováno ${processedDemands}/${enrichedDemands.length} poptávek, shod=${foundMatches.length}`,
          'system'
        );
      }

      const demandPrice = parsePrice(demandAd.price);
      if (demandPrice === null) continue;

      const demandModel = demandAd.model_ai || extractModelHeuristicLocal(demandAd.title, demandAd.description || '');
      const demandStorages = extractAllStorages(demandAd.title + ' ' + demandAd.description + ' ' + demandModel);


      // Ignorovat poptávky bez specifikovaného modelu
      if (!demandModel || demandModel.length < 3) continue;

      // Ignorovat obecné poptávky
      if (['koupím', 'hledám', 'sháním'].includes(demandAd.title.toLowerCase().trim())) continue;

      const pgSimilarityMap = new Map<string, number>();

      if (useDatabaseVectorSearch) {
        const similarRows = await getPgVectorSimilarities(demandAd.id, 0.75);
        similarRows.forEach((row: { offer_id: string; similarity: number }) => {
          pgSimilarityMap.set(row.offer_id, similarityToPercent(row.similarity));
        });
      }

      for (const offerAd of enrichedOffers) {
        if (demandAd.brand !== offerAd.brand) continue;
        if (demandAd.url === offerAd.url) continue;

        // ── Blacklist nabídky ────────────────────────────────────────────
        if (isBlacklistedOffer(offerAd.title)) continue;

        // ── Kategorie produktu musí souhlasit ────────────────────────────
        const offerCat = getProductCategory(offerAd.title);
        const demandCat = getProductCategory(demandAd.title);
        if (offerCat === 'junk' || demandCat === 'junk') continue;
        // Pokud máme konkrétní kategorii, musí se shodovat
        if (offerCat !== 'unknown' && demandCat !== 'unknown' && offerCat !== demandCat) continue;
        // Brand=Ostatní páruje jen pokud mají obě strany stejnou (nebo unknown) kategorii
        if (demandAd.brand === 'Ostatní' && offerCat !== demandCat && offerCat !== 'unknown' && demandCat !== 'unknown') continue;

        const offerPrice = parsePrice(offerAd.price);
        if (offerPrice === null) continue;

        // Cenová logika
        if (demandPrice <= offerPrice) continue;
        if (demandPrice > offerPrice * 1.6) continue;

        // Blacklist kontrola (uživatelský seznam)
        const fullText = `${demandAd.title} ${demandAd.description} ${offerAd.title} ${offerAd.description}`.toLowerCase();
        const blacklistTerms: string[] = Array.isArray(filterRules.blacklistTerms) ? filterRules.blacklistTerms : [];
        if (blacklistTerms.some(term => term && fullText.includes(String(term).toLowerCase()))) continue;

        // Whitelist kontrola
        const whitelistModels: string[] = Array.isArray(filterRules.whitelistModels) ? filterRules.whitelistModels : [];
        if (whitelistModels.length > 0) {
          const modelText = `${demandAd.title} ${offerAd.title}`.toLowerCase();
          if (!whitelistModels.some(m => modelText.includes(String(m).toLowerCase()))) continue;
        }

        // Cenové filtry
        const minPrice = typeof filterRules.minPrice === 'number' ? filterRules.minPrice : null;
        const maxPrice = typeof filterRules.maxPrice === 'number' ? filterRules.maxPrice : null;
        if (minPrice !== null && offerPrice < minPrice) continue;
        if (maxPrice !== null && offerPrice > maxPrice) continue;

        // Úložiště — pokud poptávka specifikuje varianty (256/512/1TB), nabídka musí mít jednu z nich
        const offerStorage = extractStorage(offerAd.title + ' ' + offerAd.description) ||
                            extractStorage(offerAd.model_ai || '');
        if (demandStorages.size > 0 && offerStorage && !demandStorages.has(offerStorage)) continue;


        // Tablet vs telefon kontrola
        const offerModel = offerAd.model_ai || extractModelHeuristicLocal(offerAd.title, offerAd.description || '');
        const demandIsTablet = demandModel.toLowerCase().includes('ipad') || demandModel.toLowerCase().includes('tablet');
        const offerIsTablet = offerModel.toLowerCase().includes('ipad') || offerModel.toLowerCase().includes('tablet');
        if (demandIsTablet !== offerIsTablet) continue;

        // ── Matching logika ──────────────────────────────────────────────
        let isMatch = false;
        let similarityScore = 0;

        // Title cross-check: reject if titles clearly reference different phone models
        const titleMatch = titleContainsSamePhone(demandAd.title, offerAd.title);
        if (!titleMatch) continue;

        if (useAI) {
          const dbSimilarity = pgSimilarityMap.get(offerAd.id);

          if (typeof dbSimilarity === 'number') {
            similarityScore = dbSimilarity;
            const modelMatch = checkModelMatch(demandModel, offerModel);
            isMatch = similarityScore >= 85 && modelMatch;
          } else if (demandAd.parsed_embedding && offerAd.parsed_embedding) {
            const sim = cosineSimilarity(demandAd.parsed_embedding, offerAd.parsed_embedding);
            // Skutečná cosine similarity — dřív se přičítalo +15 (strop 100),
            // takže všechny shody hlásily podobnost 100.
            similarityScore = similarityToPercent(sim);
            const modelMatch = checkModelMatch(demandModel, offerModel);
            isMatch = similarityScore >= 85 && modelMatch;
          } else {
            // Bez embeddingů: stejná škála 0–100 i práh jako keyword režim.
            // Dřív stačila modelová shoda a similarity vyšla třeba 9.
            const modelMatch = checkModelMatch(demandModel, offerModel);
            similarityScore = similarityToPercent(tokenOverlapSimilarity(demandAd.title, offerAd.title));
            isMatch = modelMatch && similarityScore >= 30;
          }
        } else {
          // Bez AI - překryv tokenů titulků, škála 0–100 jako u embeddingů
          similarityScore = similarityToPercent(tokenOverlapSimilarity(demandAd.title, offerAd.title));
          // Minimální práh: 30 % překryv tokenů
          isMatch = similarityScore >= 30;
        }

        if (isMatch) {
          similarityScore = normalizeSimilarityScore(similarityScore);
          const dedupKey = `${offerAd.url || offerAd.id}__${demandAd.url || demandAd.id}`;
          if (seenMatches.has(dedupKey)) continue;
          seenMatches.add(dedupKey);
          foundMatchKeys.add(dedupKey);

          const arbitrageScore = demandPrice - offerPrice;
          const opportunityScore = computeOpportunityScore(
            arbitrageScore,
            similarityScore,
            demandAd.date_posted || '',
            offerAd.date_posted || ''
          );
          const locScore = pscLocationScore(demandAd.location || '', offerAd.location || '');
          const baseline = median(offerPricesByBrand[demandAd.brand] || []);
          const trustScore = priceTrustScore(offerPrice, baseline);
          const realOpportunityScore = computeRealOpportunityScore(
            arbitrageScore,
            demandPrice,
            offerPrice,
            similarityScore,
            demandAd.date_posted || '',
            offerAd.date_posted || '',
            locScore,
            trustScore
          );

          if (resolvedMatchKeys.has(dedupKey)) continue;

          const matchObj: MatchResult = {
            offer: { ...offerAd, similarity: similarityScore, ai: useAI },
            demand: demandAd,
            arbitrageScore,
            opportunityScore,
            realOpportunityScore,
            expectedNetProfit: Math.max(0, Math.round(arbitrageScore - 400)),
            locationScore: locScore,
            priceTrustScore: trustScore,
            similarityScore,
          };

          foundMatches.push(matchObj);
          const outcome = await saveMatch(offerAd.id, demandAd.id, similarityScore, useAI);
          if (outcome === 'updated') updatedMatches += 1;
          else newMatches += 1;

          // Inicializovat match_meta (FK pro deal_states)
          await saveMatchMeta({ matchKey: dedupKey });
          // Inicializovat deal state
          await initDealState(dedupKey);
        }
      }
    }

    // Zastaralé shody: existující shoda, kterou aktuální pravidla už
    // nevytvářejí (např. S23 ↔ S Ultra z prvního běhu), se označí
    // status='stale' + resolved, aby zmizela z aktivních výsledků.
    // Ručně kontaktovaná/uzavřená shoda ani shoda s poznámkou se neztratí.
    // Při filtrovaném porovnání se neznačkuje — nefiltrované shody by
    // jinak vypadaly jako zastaralé.
    const hasFilters = Boolean(
      (filterRules.blacklistTerms?.length) || (filterRules.whitelistModels?.length) ||
      filterRules.minPrice != null || filterRules.maxPrice != null || filterRules.minStorageGb != null
    );
    let staleMatches = 0;
    if (!hasFilters && typeof markMatchStale === 'function') {
      for (const existing of existingMatches) {
        if (foundMatchKeys.has(existing.matchKey)) continue;
        if (existing.resolved || existing.status !== 'new' || (existing.note || '').trim()) continue;
        if (await markMatchStale(existing.matchKey)) staleMatches += 1;
      }
    }
    if (staleMatches > 0) {
      pushRuntimeLog(`Označeno ${staleMatches} zastaralých shod (už nesplňují pravidla porovnání).`, 'system');
    }

    // Seřazení výsledků
    foundMatches.sort(
      (a, b) => (b.realOpportunityScore - a.realOpportunityScore) || (b.arbitrageScore - a.arbitrageScore)
    );

    pushRuntimeLog(
      `Porovnání dokončeno. Nalezeno ${foundMatches.length} shod.`,
      foundMatches.length > 0 ? 'success' : 'system'
    );

    return {
      message: `Porovnání dokončeno! Nalezeno ${foundMatches.length} shod (nových ${newMatches}, aktualizovaných ${updatedMatches}, zastaralých ${staleMatches}). ${useAI ? '(AI embeddingy)' : '(Klíčová slova)'}`,
      data: foundMatches,
      summary: {
        totalMatches: foundMatches.length,
        newMatches,
        updatedMatches,
        staleMatches,
        message: useAI ? 'AI embedding matching' : 'Keyword matching',
        useAI,
      },
    };
  } finally {
    isMatchingActive = false;
  }
};

// ========================================
// Helper funkce pro AI enrichment
// ========================================

const enrichWithAI = async (ads: any[]): Promise<any[]> => {
  const enriched: any[] = [];
  const needingModel = ads.filter(a => !a.model_ai).length;
  const needingEmbedding = ads.filter(a => !a.embedding).length;
  
  pushRuntimeLog(`Zpracovávám ${ads.length} inzerátů pomocí AI (z toho ${needingModel} nových modelů a ${needingEmbedding} embeddingů)...`, 'system');
  
  let processed = 0;
  for (const ad of ads) {
    processed++;
    if (!ad.model_ai || !ad.embedding) {
      if (processed % 5 === 0 || processed === 1) {
         pushRuntimeLog(`Postup AI zpracování: ${processed}/${ads.length} inzerátů (probíhá Ollama)...`, 'system');
      }
    } else if (processed % 50 === 0) {
      pushRuntimeLog(`Skenováno: ${processed}/${ads.length} inzerátů (zpracováno v DB)...`, 'system');
    }

    const model = ad.model_ai || await extractModelWithAI(ad.title, ad.description);
    if (model && !ad.model_ai) {
      await updateAdModelAi(ad.id, model);
    }

    let embeddingData = ad.embedding ? JSON.parse(ad.embedding) : null;
    if (!embeddingData) {
      embeddingData = await getEmbeddingFromOllama(`${ad.title} ${ad.description}`);
      if (embeddingData) {
        await updateAdEmbedding(ad.id, JSON.stringify(embeddingData));
      }
    }
    enriched.push({ ...ad, model_ai: model, parsed_embedding: embeddingData });
  }

  return enriched;
};

const extractModelWithAI = async (title: string, description: string): Promise<string> => {
  const ollamaModel = ollamaManager.getModel();
  
  if (isEmbeddingOnlyModel(ollamaModel)) {
    return extractModelHeuristic(title, description);
  }

  try {
    const prompt = `Extract only the specific mobile phone model name and its storage capacity (in GB) from this ad.
Format: "Model Name GB". Exclude brand.
If it's an iPhone, include the number and Pro/Max/Plus.
Title: "${title}"
Description: "${description.substring(0, 100)}"
Model:`;

    const cacheKey = getAICacheKey(prompt, ollamaModel);
    const cached = getCachedAIResponse(cacheKey);
    if (cached) return cached;

    const response = await axios.post(
      ollamaManager.createUrl('/api/generate'),
      {
        model: ollamaModel,
        prompt: prompt,
        stream: false,
        options: {
          num_ctx: 2048,
          temperature: 0.1,
        },
      },
      { timeout: 90000 }
    );

    const result = response.data.response.trim();
    setCachedAIResponse(cacheKey, result);
    return result;
  } catch (error: any) {
    const details = String(error.response?.data?.error || '').toLowerCase();
    if (details.includes('does not support generate')) {
      return extractModelHeuristic(title, description);
    }
    console.error('AI Extraction failed:', error.message);
    return extractModelHeuristic(title, description);
  }
};

const extractModelHeuristic = (title: string, description: string): string => {
  const text = `${title} ${description}`.toLowerCase();
  
  // iPhone pattern
  const iphoneMatch = text.match(/iphone\s*(\d+)(e)?\s*(pro max|pro|max|plus|mini|air|duo)?\s*(\d{2,3})?gb/i)
    || text.match(/iphone\s+(air|se|duo)\b/i);
  if (iphoneMatch) {
    if (!/^\d+$/.test(iphoneMatch[1] || '')) return `iPhone ${iphoneMatch[1]}`;
    const variant = iphoneMatch[2] ? 'e' : iphoneMatch[3];
    return `iPhone ${iphoneMatch[1]}${variant ? (variant === 'e' ? 'e' : ' ' + variant) : ''}${iphoneMatch[4] ? ' ' + iphoneMatch[4] + 'GB' : ''}`.trim();
  }

  // Samsung pattern
  const samsungMatch = text.match(/galaxy\s*(s|a|z|note)\s*(\d+[a-z]?)\s*(\d{2,3})?gb/i);
  if (samsungMatch) {
    return `Galaxy ${samsungMatch[1]}${samsungMatch[2]}${samsungMatch[3] ? ' ' + samsungMatch[3] + 'GB' : ''}`.trim();
  }

  // Generic pattern
  const genericMatch = text.match(/([a-z]+\s*\d+[a-z]?(?:\s*pro|\s*max|\s*plus)?)(?:\s+(\d{2,3})gb)?/i);
  if (genericMatch) {
    return `${genericMatch[1]}${genericMatch[2] ? ' ' + genericMatch[2] + 'GB' : ''}`.trim();
  }

  return title.substring(0, 50);
};

const getEmbeddingFromOllama = async (text: string): Promise<number[] | null> => {
  try {
    const ollamaModel = ollamaManager.getModel();
    const cacheKey = getAICacheKey(`embedding:${text}`, ollamaModel);
    const cached = getCachedAIResponse(cacheKey);
    if (cached) return cached;

    const response = await axios.post(
      ollamaManager.createUrl('/api/embeddings'),
      {
        model: ollamaModel,
        prompt: text,
        options: {
          num_ctx: 2048,
        },
      },
      { timeout: 120000 }
    );

    const embedding = response.data.embedding || null;
    if (embedding) {
      setCachedAIResponse(cacheKey, embedding);
    }
    return embedding;
  } catch (error) {
    console.error('Embedding failed:', error);
    return null;
  }
};

const isEmbeddingOnlyModel = (model: string): boolean => {
  const embeddingOnlyModels = ['all-minilm', 'mxbai-embed', 'nomic-embed', 'bge-m3', 'bge-large'];
  return embeddingOnlyModels.some(m => model.toLowerCase().includes(m));
};

// ========================================
// Scoring funkce
// ========================================

const computeOpportunityScore = (
  arbitrageScore: number,
  similarityScore: number,
  demandDate: string,
  offerDate: string
): number => {
  const profitComponent = Math.min(100, (arbitrageScore - 400) / 70);
  const similarityComponent = similarityScore;
  const freshnessComponent = computeFreshnessScore(demandDate, offerDate);
  
  return Math.round(
    profitComponent * 0.4 +
    similarityComponent * 0.35 +
    freshnessComponent * 0.25
  );
};

const computeRealOpportunityScore = (
  arbitrageScore: number,
  demandPrice: number,
  offerPrice: number,
  similarityScore: number,
  demandDate: string,
  offerDate: string,
  locationScore: number,
  priceTrustScore: number
): number => {
  const netProfit = Math.max(0, arbitrageScore - 400);
  const profitComponent = Math.min(100, (netProfit - 400) / 70);
  const marginComponent = Math.min(100, ((demandPrice - offerPrice) / demandPrice) * 100);
  const freshnessComponent = computeFreshnessScore(demandDate, offerDate);

  return Math.round(
    profitComponent * 0.28 +
    similarityScore * 0.23 +
    marginComponent * 0.16 +
    freshnessComponent * 0.13 +
    locationScore * 0.10 +
    priceTrustScore * 0.10
  );
};

const computeFreshnessScore = (demandDate: string, offerDate: string): number => {
  const now = new Date();
  const demandParsed = parseDate(demandDate) || now;
  const offerParsed = parseDate(offerDate) || now;

  const demandAge = (now.getTime() - demandParsed.getTime()) / (1000 * 60 * 60 * 24);
  const offerAge = (now.getTime() - offerParsed.getTime()) / (1000 * 60 * 60 * 24);

  const demandFreshness = Math.max(0, 100 - demandAge * 10);
  const offerFreshness = Math.max(0, 100 - offerAge * 10);

  return Math.round((demandFreshness + offerFreshness) / 2);
};

const checkModelMatch = (demandModel: string, offerModel: string): boolean => {
  const demandNorm = demandModel.toLowerCase().trim();
  const offerNorm = offerModel.toLowerCase().trim();

  if (!demandNorm || !offerNorm) return false;
  if (demandNorm.length < 3 || offerNorm.length < 3) return false;

  const stripStorage = (s: string) => s.replace(/\d{2,4}\s*gb/gi, '').replace(/\d+\s*tb/gi, '').trim();
  const demandBase = stripStorage(demandNorm);
  const offerBase = stripStorage(offerNorm);

  if (demandBase === offerBase) return true;

  // iPhone / Galaxy / Pixel podpisy včetně tvarů bez „galaxy“
  // („Samsung S23“ vs „S Ultra“ se nesmí spojit).
  const signatureVerdict = titlesModelCompatible(demandBase, offerBase);
  const hasSignature = (t: string) => /iphone|galaxy|samsung|pixel|\bs\d{2}\b|\bs ultra\b/.test(t);
  if (hasSignature(demandBase) || hasSignature(offerBase)) return signatureVerdict;

  // Generic model matching — extract brand+number pattern and compare strictly
  const genericPattern = /([a-z]+)\s*(\d+)\s*([a-z]*)/i;
  const demandGeneric = demandBase.match(genericPattern);
  const offerGeneric = offerBase.match(genericPattern);
  if (demandGeneric && offerGeneric) {
    if (demandGeneric[1]!.toLowerCase() !== offerGeneric[1]!.toLowerCase()) return false;
    if (demandGeneric[2] !== offerGeneric[2]) return false;
    if ((demandGeneric[3] || '').toLowerCase() !== (offerGeneric[3] || '').toLowerCase()) return false;
    return true;
  }

  return false;
};

/**
 * Modelová kontrola titulků: různé generace/varianty (S23 vs S Ultra,
 * iPhone 17 vs 17 Pro) se nespojují, i když embedding říká opak.
 */
const titleContainsSamePhone = (demandTitle: string, offerTitle: string): boolean =>
  titlesModelCompatible(demandTitle, offerTitle);

// ========================================
// Kategorie produktu
// ========================================

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  phone:       ['iphone', 'samsung a', 'samsung s', 'galaxy a', 'galaxy s', 'pixel', 'xiaomi', 'redmi', 'poco', 'realme', 'oneplus', 'huawei', 'oppo', 'vivo', 'motorola', 'telefon', 'mobil', 'smartphone'],
  tablet:      ['ipad', 'galaxy tab', 'tab s', 'tablet', 'surface duo', 'surface pro'],
  watch:       ['watch', 'hodinky', 'galaxy watch', 'apple watch', 'smartwatch', 'band'],
  accessories: ['airpods', 'sluchátk', 'earpods', 'pouzdro', 'kryt', 'nabíječ', 'kabel', 'adaptér', 'powerbank'],
  junk:        ['tarif', 'volání', 'sim', 'předplacenou', 'blatník', 'díl', 'splátk', 'na koupi', 'whatsapp', 'barcode'],
};

const getProductCategory = (title: string): string => {
  // Příslušenství má přednost před značkou telefonu v titulku
  // („Tvrzené sklo pro Xiaomi“ není telefon).
  if (isAccessoryTitle(title)) return 'accessories';
  const t = title.toLowerCase();
  for (const [cat, kws] of Object.entries(CATEGORY_KEYWORDS)) {
    if (cat === 'accessories') continue;
    if (kws.some(kw => t.includes(kw))) return cat;
  }
  return 'unknown';
};

// ========================================
// Blacklist nabídek
// ========================================

const OFFER_BLACKLIST_PATTERNS: RegExp[] = [
  /^\d{9,}/,            // telefonní číslo jako název
  /tarif/i,
  /volání/i,
  /na\s+splátk/i,
  /blatník/i,
  /díl\s/i,
  /^prodám$/i,          // prázdný název
  /^\s*[\d\W]+\s*$/,   // jen čísla / symboly
  /whatsapp/i,
  /\@whatsapp/i,
];

const isBlacklistedOffer = (title: string): boolean =>
  OFFER_BLACKLIST_PATTERNS.some(re => re.test(title.trim()));

// ========================================
// Jaccard similarity na tokenech
// ========================================

/**
 * Překryv tokenů titulků 0–1 (overlap coefficient): podíl společných tokenů
 * vůči kratšímu titulku. Na rozdíl od Jaccarda netrestá dlouhý popisný
 * titulek nabídky proti krátké poptávce („Koupím iPhone 13 Pro“).
 */
const tokenOverlapSimilarity = (a: string, b: string): number => {
  const tokenize = (s: string) =>
    new Set(s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(t => t.length > 1));
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  const intersection = [...ta].filter(t => tb.has(t)).length;
  return intersection / Math.min(ta.size, tb.size);
};

// ========================================
// PSČ-based location score
// ========================================

// Mapa PSČ prefix → region číslo (1–14 kraje ČR)
const PSC_REGION: Record<string, number> = {
  '1': 1,  // Praha
  '2': 2,  // Středočeský
  '3': 3,  // Jihočeský
  '4': 4,  // Ústecký
  '5': 5,  // Pardubický + Královehradecký
  '6': 6,  // Jihomoravský
  '7': 7,  // Olomoucký
  '70': 7, '71': 7, '72': 7,
  '73': 8, '74': 8, '75': 8, // Moravskoslezský
  '76': 9, '77': 9,          // Zlínský
  '78': 7, '79': 7,
  '8': 10, // Moravskoslezský (zbytek)
};

// Sousedství krajů ČR (obousměrné) — id = PSC_REGION hodnoty
const ADJACENT_REGIONS = new Set<string>([
  '1-2', '2-1', // Praha ↔ Středočeský
  '1-3', '3-1', // Praha ↔ Jihočeský (hraničí přes Středočeský, v praxi podobná vzdálenost)
  '2-3', '3-2', // Středočeský ↔ Jihočeský
  '2-4', '4-2', // Středočeský ↔ Ústecký
  '2-5', '5-2', // Středočeský ↔ Pardubický/Královéhradecký
  '3-6', '6-3', // Jihočeský ↔ Jihomoravský
  '4-5', '5-4', // Ústecký ↔ Pardubický
  '5-6', '6-5', // Pardubický ↔ Jihomoravský
  '5-7', '7-5', // Pardubický ↔ Olomoucký
  '6-7', '7-6', // Jihomoravský ↔ Olomoucký
  '6-9', '9-6', // Jihomoravský ↔ Zlínský
  '7-8', '8-7', // Olomoucký ↔ Moravskoslezský
  '7-9', '9-7', // Olomoucký ↔ Zlínský
  '8-9', '9-8', // Moravskoslezský ↔ Zlínský
  '8-10','10-8',// Moravskoslezský (duplicitní PSC)
]);


const extractPsc = (location: string): string | null => {
  const m = location.match(/(\d{3})\s?\d{2}/);
  return m ? m[1]! : null;
};

const pscLocationScore = (loc1: string, loc2: string): number => {
  const p1 = extractPsc(loc1);
  const p2 = extractPsc(loc2);
  if (!p1 || !p2) return locationSimilarity(loc1, loc2);
  if (p1 === p2) return 100;                           // stejné město
  const r1 = PSC_REGION[p1.slice(0, 2)] ?? PSC_REGION[p1[0]!] ?? 0;
  const r2 = PSC_REGION[p2.slice(0, 2)] ?? PSC_REGION[p2[0]!] ?? 0;
  if (r1 && r2 && r1 === r2) return 75;               // stejný kraj
  if (r1 && r2 && ADJACENT_REGIONS.has(`${r1}-${r2}`)) return 50; // sousední kraj
  return 30;                                           // vzdálené regiony
};

// ========================================
// Utility funkce
// ========================================

// Placeholder ceny (1 Kč, 111 111 Kč) do porovnání nevstupují.
const parsePrice = (priceStr: string): number | null => parseRealisticPrice(priceStr);

const extractStorage = (text: string): number | null => {
  const match = text.match(/(\d{2,4})\s*gb/i);
  return match?.[1] ? parseInt(match[1], 10) : null;
};

/**
 * Extrahuje VŠECHNY velikosti úložiště z textu (GB i TB).
 * Vrací Set<number> v GB — prázdný Set = bez specifikace.
 * Příklad: "256GB/512GB/1TB" → Set {256, 512, 1024}
 */
const extractAllStorages = (text: string): Set<number> => {
  const result = new Set<number>();
  // GB hodnoty
  const gbMatches = text.matchAll(/(\d{2,4})\s*gb/gi);
  for (const m of gbMatches) {
    const val = parseInt(m[1]!, 10);
    if (val >= 16 && val <= 2048) result.add(val);
  }
  // TB hodnoty → převod na GB
  const tbMatches = text.matchAll(/(\d+)\s*tb/gi);
  for (const m of tbMatches) {
    const val = parseInt(m[1]!, 10) * 1024;
    if (val >= 256 && val <= 4096) result.add(val);
  }
  return result;
};


const cosineSimilarity = (a: number[], b: number[]): number => {
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ai = a[i]!;
    const bi = b[i]!;
    dotProduct += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }
  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  return denominator === 0 ? 0 : dotProduct / denominator;
};

const getSimilarity = (s1: string, s2: string): number => {
  const longer = s1.length > s2.length ? s1 : s2;
  const shorter = s1.length > s2.length ? s2 : s1;
  if (longer.length === 0) return 1.0;
  
  const costs = new Array(shorter.length + 1);
  for (let i = 0; i <= shorter.length; i++) costs[i] = i;
  
  for (let i = 1; i <= longer.length; i++) {
    let prev = costs[0];
    costs[0] = i;
    for (let j = 1; j <= shorter.length; j++) {
      const temp = costs[j];
      if (longer.charAt(i - 1) === shorter.charAt(j - 1)) {
        costs[j] = prev;
      } else {
        costs[j] = Math.min(Math.min(costs[j - 1], prev), costs[j]) + 1;
      }
      prev = temp;
    }
  }
  
  const distance = costs[shorter.length];
  return 1.0 - (distance / longer.length);
};

const locationSimilarity = (loc1: string, loc2: string): number => {
  const a = loc1.toLowerCase().trim();
  const b = loc2.toLowerCase().trim();
  if (!a || !b) return 55;
  if (a === b) return 100;
  
  const tokenA = new Set(a.split(/[\s,.-]+/).filter(Boolean));
  const tokenB = new Set(b.split(/[\s,.-]+/).filter(Boolean));
  let inter = 0;
  tokenA.forEach(t => { if (tokenB.has(t)) inter += 1; });
  const denom = Math.max(1, Math.max(tokenA.size, tokenB.size));
  return Math.round(Math.max(35, Math.min(100, (inter / denom) * 100)));
};

const median = (nums: number[]): number => {
  const filtered = nums.filter(n => n != null && !isNaN(n));
  if (!filtered.length) return 0;
  const arr = [...filtered].sort((a, b) => a - b);
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid]! : ((arr[mid - 1] ?? 0) + (arr[mid] ?? 0)) / 2;
};

export const priceTrustScore = (price: number, baseline: number): number => {
  if (!baseline || baseline <= 0) return 60;
  const deviation = Math.abs(price - baseline) / baseline;
  if (deviation < 0.1) return 100;
  if (deviation < 0.2) return 80;
  if (deviation < 0.3) return 60;
  if (deviation < 0.5) return 40;
  return 20;
};

const parseDate = (dateStr: string): Date | null => {
  if (!dateStr) return null;
  const now = new Date();
  const str = dateStr.toLowerCase().trim();

  if (str.includes('dnes') || str.includes('today')) return now;
  if (str.includes('včera') || str.includes('yesterday')) {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return yesterday;
  }

  const parsed = new Date(dateStr);
  return isNaN(parsed.getTime()) ? null : parsed;
};

// Cache pro ceny podle brandu
const offerPricesByBrand: Record<string, number[]> = {};
