/**
 * Scraping Controller - Scrapování inzerátů
 */

import type { Request, Response } from 'express';
import { scrapeAllBrands } from '../services/scraping.service.js';
import { pushRuntimeLog } from '../utils/logger.js';
import { ScraperFactory } from '../scrapers/index.js';
import { saveAd } from '../database.js';
import type { AdSource } from '../../../types.js';

export const scrapeAll = async (req: Request, res: Response): Promise<void> => {
  const { selectors, scrapingOptions, fullRescan } = req.body;

  if (!selectors) {
    res.status(400).json({ message: 'Chybí povinná konfigurace.' });
    return;
  }

  try {
    const result = await scrapeAllBrands(selectors, {
      ...(scrapingOptions || {}),
      // Plný rescan lze zadat i jako top-level parametr těla.
      fullRescan: fullRescan === true || scrapingOptions?.fullRescan === true,
    });
    
    res.json({
      message: result.message,
      data: result.data,
    });
  } catch (error) {
    pushRuntimeLog(`Chyba scrapování: ${error instanceof Error ? error.message : 'neznámá chyba'}`, 'error');
    console.error('Během scrapování došlo k chybě:', error);
    const errorMessage = error instanceof Error ? error.message : 'Došlo k neznámé chybě';
    res.status(500).json({ message: 'Během scrapování došlo k chybě.', error: errorMessage });
  }
};

export const runScrapeMulti = async (body: any, onProgress?: (pct: number, msg: string) => Promise<void>, isCancelled?: () => Promise<boolean>): Promise<any> => {
  const { enabledPlatforms, scrapingOptions } = body ?? {};

  const platforms: string[] = enabledPlatforms || ['bazos_cz'];

  if (!Array.isArray(platforms) || platforms.length === 0) {
    throw new Error('enabledPlatforms musí být neprázdné pole');
  }
  {

    let totalOffers = 0;
    let totalDemands = 0;
    let totalSaved = 0;
    let totalUpdated = 0;
    let totalSkippedDuplicates = 0;
    const platformResults: Record<string, any> = {};
    const successPlatforms: string[] = [];
    
    const opts = scrapingOptions || {};
    const fullRescan = body.fullRescan === true || opts.fullRescan === true;
    const safeOptions = {
      stopOnKnownAd: fullRescan ? false : opts.stopOnKnownAd !== false,
      fullRescan,
      maxAdsPerTypePerBrand: Math.max(1, Math.min(500, Number(opts.maxAdsPerTypePerBrand || 100))),
    };

    for (const [index, platform] of platforms.entries()) {
      if (isCancelled && await isCancelled()) throw new Error('__cancelled__');
      await onProgress?.(Math.round((index / platforms.length) * 100), `Scrapuji ${platform}…`);
      try {
        pushRuntimeLog(`Začínám scrape pro platformu ${platform}`, 'system');
        const scraper = ScraperFactory.create(platform as AdSource);

        const offerResult = await scraper.scrape('nabidka', safeOptions);
        const demandResult = await scraper.scrape('poptavka', safeOptions);

        // Inzeráty skutečně uložit a počítat podle finální klasifikace;
        // dřív se jen hlásily jako uložené, aniž by se do DB dostaly.
        let offers = 0;
        let demands = 0;
        let saved = 0;
        let updated = 0;
        let skippedDuplicates = 0;
        const seen = new Set<string>();
        for (const ad of [...offerResult.ads, ...demandResult.ads]) {
          const key = (ad as any).url || (ad as any).id;
          if (key && seen.has(key)) {
            skippedDuplicates += 1;
            continue;
          }
          if (key) seen.add(key);
          if ((ad as any).ad_type === 'poptavka') demands += 1;
          else offers += 1;
          const outcome = await saveAd({
            id: (ad as any).id,
            title: (ad as any).title,
            price: (ad as any).price,
            link: (ad as any).url || (ad as any).link,
            date_posted: (ad as any).date_posted,
            brand: (ad as any).brand,
            ad_type: (ad as any).ad_type,
            scraped_at: (ad as any).scraped_at || new Date().toISOString(),
            description: (ad as any).description,
            location: (ad as any).location,
            image_url: (ad as any).image_url,
            source: (ad as any).source || platform,
            external_id: (ad as any).external_id,
          });
          if (outcome === 'updated') updated += 1;
          else saved += 1;
        }

        totalOffers += offers;
        totalDemands += demands;
        totalSaved += saved;
        totalUpdated += updated;
        totalSkippedDuplicates += skippedDuplicates;

        platformResults[platform] = {
          offers,
          demands,
          saved,
          updated,
          skippedDuplicates,
        };
        successPlatforms.push(platform);
        pushRuntimeLog(`Platforma ${platform} dokončena: Nabídky: ${offers}, Poptávky: ${demands}`, 'success');
      } catch (err: any) {
        pushRuntimeLog(`Chyba scrapování platformy ${platform}: ${err.message}`, 'error');
        console.error(`Během scrapování platformy ${platform} došlo k chybě:`, err);
      }
    }

    return {
      message: `Scrapování dokončeno! Načteno ${totalOffers} nabídek a ${totalDemands} poptávek; do DB nově uloženo ${totalSaved}, aktualizováno ${totalUpdated}, duplicit přeskočeno ${totalSkippedDuplicates} z platforem: ${successPlatforms.join(', ')}.`,
      data: {
        totalAds: totalOffers + totalDemands,
        totalSaved: totalSaved,
        totalUpdated,
        totalSkippedDuplicates,
        fullRescan,
        platformResults,
        successPlatforms,
      },
    };
  }
};

export const scrapeAllMulti = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json(await runScrapeMulti(req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'neznámá chyba';
    pushRuntimeLog(`Chyba multi-platform scrapování: ${message}`, 'error');
    res.status(message.includes('enabledPlatforms') ? 400 : 500).json({ success: false, message: 'Během multi-platform scrapování došlo k chybě.', error: message });
  }
};
