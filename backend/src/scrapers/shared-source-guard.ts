/**
 * Sdílená instance SourceGuardu pro všechny cesty scrapingu (INZ-02).
 * Hlavní cesta (services/scraping.service.ts) i multi-platform cesta
 * (scrapers/BaseScraper.ts přes POST /scraping/multi) musí používat
 * tutéž instanci: dvě instance by měly oddělenou cache i throttle
 * frontu a dohromady by limit četnosti na host překročily.
 */
import axios from 'axios';
import { SourceGuard } from './source-guard.js';
import { pushRuntimeLog } from '../utils/logger.js';

export const sharedSourceGuard = new SourceGuard({
  fetchRobots: async (robotsUrl) => {
    try { const r = await axios.get(robotsUrl, { timeout: 5000 }); return String(r.data); }
    catch (e: any) { return e?.response?.status === 404 ? '' : null; }
  },
  onWarn: (m) => pushRuntimeLog(m, 'system'),
});

/** Reset sdíleného SourceGuardu pro testy (cache/robots/throttle). */
export const resetSourceGuardForTests = (): void => sharedSourceGuard.resetForTests();
