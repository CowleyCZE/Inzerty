/**
 * MCP zápisové (W), externí (X) a destruktivní (D) nástroje (fáze 3).
 * Scopes řeší server.ts: read jen R, write R+W+X, admin vše.
 * D nástroje jsou dvoufázové: dry_run vrátí jednorázový potvrzovací token
 * (platnost 5 minut, v DB jen hash), confirm ho spotřebuje; před mazáním
 * databáze/checkpointů se dělá záloha SQLite.
 * Zápisy podporují idempotency_key: opakované volání se stejným klíčem
 * vrátí původní výsledek bez opakování akce.
 * X nástroje mají rate limit a v popisu jasný externí dopad.
 */
import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';
import {
  addToWatchlist, bulkUpdateMatches, clearAllCheckpoints, clearDatabase,
  deleteCalendarEvent, deleteCheckpoint, generateICal, getCalendarEvent,
  getConversationHistory, getDealState, getMatchMetaByKey, getMeetingFeedback,
  initDealState, markMatchesAsSeen, removeFromWatchlist, resolveFraudFlag,
  saveCalendarEvent, saveConversation, saveEmailTemplate, saveFraudThresholds,
  saveMatchMeta, saveMeetingFeedback, saveMessageTemplate, saveNegotiation,
  savePriorityWeights, scheduleFollowup, updateCalendarEventStatus,
  updateDealState, updatePatternUsage,
} from '../database.js';
import { backupSqliteDb } from '../database/connection.js';
import { queryOne, runQuery } from '../utils/db-helpers.js';
import { cancelJob, startJob, JobConflictError } from '../services/jobs.service.js';
import { scrapeAllBrands } from '../services/scraping.service.js';
import { findMatches } from '../services/matching.service.js';
import { runScrapeMulti } from '../controllers/scraping.controller.js';
import { runAutomationPipeline } from '../controllers/automation.controller.js';
import { analyzeFraudForMatch } from '../controllers/fraud.controller.js';
import { followupAction } from '../controllers/followups.controller.js';
import {
  fetchMatchContexts, getPriorityScore, getPrioritySettings,
  getPriorityWeightsResponse, getUserCapacity, persistPriority,
  recalculateAllPriorities, savePrioritySettings, saveUserCapacity,
} from '../controllers/priority.controller.js';
import {
  analyzeNegotiationMessage, calculateNegotiation, decideNegotiationCounter,
  getNegotiationContext, loadNegotiationSettings, saveNegotiationHistory,
  saveNegotiationSettings,
} from '../controllers/negotiation.controller.js';
import { applySettings } from '../controllers/settings.controller.js';
import { applyAlertsConfig, notifyTopMatches, sendTestAlert } from '../controllers/alerts.controller.js';
import { applyEmailSettings, sendEmailNow } from '../controllers/email.controller.js';
import { applySheetsConfig, exportRowsToSheets, rowsToCsv } from '../controllers/export.controller.js';
import { generateAIMessage } from '../services/ai.service.js';
import { previewSystemUpdate, runSystemUpdate } from '../services/system-update.service.js';
import { listMatches } from '../services/catalog.service.js';
import { setDealStateWithAutoFollowup } from '../services/deal-followup.service.js';
import { ollamaManager } from '../utils/ollama-manager.js';
import { wsService } from '../websocket.js';
import { DEAL_STATES, MATCH_STATUSES, PRIORITIES } from '../utils/validation.js';
import type { ToolDef } from './read-tools.js';
import { McpToolError, confirmationError, notFoundError, validationError } from './errors.js';

const idem = {
  idempotency_key: z.string().min(8).max(128).optional()
    .describe('Volitelný klíč idempotence: opakování se stejným klíčem vrátí původní výsledek bez opakování akce.'),
};
const matchKey = z.string().min(1).max(500).describe('Klíč shody offerUrl__demandUrl.');

/** Obalí handler idempotencí (jen když je klíč předán). */
const withIdempotency = (tool: string, fn: (args: any) => Promise<unknown>) =>
  async (args: any): Promise<unknown> => {
    const key = args?.idempotency_key;
    if (!key) return fn(args);
    const existing = await queryOne<any>(
      'SELECT result_json FROM mcp_idempotency WHERE key = ?', [key],
      'SELECT result_json FROM mcp_idempotency WHERE key = $1', [key],
    ).catch(() => null);
    if (existing) return { ...(JSON.parse(existing.result_json) as object), idempotentReplay: true };
    const result = await fn(args);
    await runQuery(
      'INSERT INTO mcp_idempotency (key, tool, result_json, created_at) VALUES (?, ?, ?, ?)',
      [key, tool, JSON.stringify(result ?? null).slice(0, 100_000), new Date().toISOString()],
      'INSERT INTO mcp_idempotency (key, tool, result_json, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (key) DO NOTHING',
      [key, tool, JSON.stringify(result ?? null).slice(0, 100_000), new Date().toISOString()],
    ).catch(() => undefined);
    return result;
  };

/** Jednoduchý rate limit pro X nástroje (per proces). */
const rateBuckets = new Map<string, number[]>();
const rateLimit = (tool: string, maxPerHour: number): void => {
  const now = Date.now();
  const hits = (rateBuckets.get(tool) ?? []).filter((t) => now - t < 3_600_000);
  if (hits.length >= maxPerHour) {
    throw new McpToolError('rate_limited', 'rate_limit', `Rate limit nástroje ${tool}: max ${maxPerHour} volání za hodinu. Zkus to později.`, 'Počkej a zkus to později; neopakuj volání okamžitě.', true);
  }
  hits.push(now);
  rateBuckets.set(tool, hits);
};
export const __resetRateLimitsForTests = (): void => rateBuckets.clear();

const CONFIRM_TTL_MS = 5 * 60 * 1000;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Dvoufázové potvrzení D nástrojů: bez tokenu = dry_run s popisem dopadu. */
const twoPhase = async (
  tool: string,
  args: any,
  describe: () => Promise<string | Record<string, unknown>>,
  execute: () => Promise<unknown>,
  instruction = 'Nic nebylo smazáno. Pro provedení zavolej nástroj znovu se stejnými parametry a confirm_token. Token platí 5 minut a je jednorázový.',
): Promise<unknown> => {
  const { confirm_token: _ignored, idempotency_key: _i, ...rest } = args ?? {};
  if (!args?.confirm_token) {
    const token = randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + CONFIRM_TTL_MS).toISOString();
    await runQuery(
      'INSERT INTO mcp_confirmations (token_hash, tool, args_json, expires_at, used, created_at) VALUES (?, ?, ?, ?, 0, ?)',
      [hashToken(token), tool, JSON.stringify(rest), expiresAt, new Date().toISOString()],
      'INSERT INTO mcp_confirmations (token_hash, tool, args_json, expires_at, used, created_at) VALUES ($1, $2, $3, $4, 0, $5)',
      [hashToken(token), tool, JSON.stringify(rest), expiresAt, new Date().toISOString()],
    );
    const described = await describe();
    return {
      dryRun: true,
      ...(typeof described === 'string' ? { impact: described } : described),
      confirm_token: token,
      expiresAt,
      instruction,
    };
  }
  const row = await queryOne<any>(
    'SELECT * FROM mcp_confirmations WHERE token_hash = ?', [hashToken(String(args.confirm_token))],
    'SELECT * FROM mcp_confirmations WHERE token_hash = $1', [hashToken(String(args.confirm_token))],
  );
  if (!row || row.tool !== tool) throw confirmationError('confirmation_invalid', 'Neplatný potvrzovací token pro tento nástroj.');
  if (row.used) throw confirmationError('confirmation_reused', 'Potvrzovací token už byl použit.');
  if (new Date(row.expires_at).getTime() < Date.now()) throw confirmationError('confirmation_expired', 'Potvrzovací token vypršel, zopakuj dry_run.');
  if (JSON.stringify(JSON.parse(row.args_json ?? '{}')) !== JSON.stringify(rest)) {
    throw confirmationError('confirmation_args_mismatch', 'Parametry se liší od dry_run, zopakuj dry_run se stejnými parametry.');
  }
  await runQuery(
    'UPDATE mcp_confirmations SET used = 1 WHERE token_hash = ?', [row.token_hash],
    'UPDATE mcp_confirmations SET used = 1 WHERE token_hash = $1', [row.token_hash],
  );
  return execute();
};

const confirmArg = {
  confirm_token: z.string().optional()
    .describe('Bez tokenu nástroj jen popíše dopad (dry_run) a vrátí token; s tokenem a stejnými parametry akci provede.'),
  ...idem,
};

const DEFAULT_SELECTORS = {
  item: '.inzeraty.inzeratyflex', title: '.nadpis', price: '.inzeratycena',
  date: '.velikost10', link: '.nadpis a', description: '.popis', location: '.inzeratylok', image: '.obrazek',
};

const startJobTool = async (
  type: 'scrape' | 'compare' | 'automation' | 'recalculate',
  params: unknown,
  runner: (ctx: any) => Promise<unknown>,
) => {
  try {
    const jobId = await startJob(type, params, runner);
    return { jobId, status: 'queued', hint: 'Stav sleduj přes inzerty_jobs_get.' };
  } catch (error) {
    if (error instanceof JobConflictError) throw new McpToolError('job_conflict', 'conflict', error.message, 'Počkej na dokončení běžícího jobu (inzerty_jobs_list) a pak to zkus znovu.');
    throw error;
  }
};

const exportRows = async (limit: number): Promise<Array<Record<string, any>>> => {
  const rows: any = await listMatches({ limit, offset: 0 } as any).catch(() => []);
  const list = Array.isArray(rows) ? rows : (rows?.items ?? rows?.matches ?? []);
  return list.slice(0, limit).map((m: any) => ({
    match_key: m.match_key ?? m.matchKey ?? '',
    offer_title: m.offer_title ?? m.offer?.title ?? '',
    offer_price: m.offer_price ?? m.offer?.price ?? '',
    offer_url: m.offer_url ?? m.offer?.url ?? '',
    demand_title: m.demand_title ?? m.demand?.title ?? '',
    demand_price: m.demand_price ?? m.demand?.price ?? '',
    demand_url: m.demand_url ?? m.demand?.url ?? '',
    arbitrage_score: m.arbitrage_score ?? m.arbitrageScore ?? '',
    similarity: m.similarity ?? m.similarityScore ?? '',
  }));
};

export const writeTools: ToolDef[] = [
  // --- Joby a dlouhé operace ---
  {
    name: 'inzerty_scrape_start', risk: 'X',
    description: 'Spustí scrapování inzerátů z Bazoše (a případně dalších platforem) jako job na pozadí. EXTERNÍ DOPAD: HTTP požadavky na Bazoš. Vrací jobId; stav přes inzerty_jobs_get. Stejný typ jobu nesmí běžet dvakrát. Výchozí režim je inkrementální (checkpointy); fullRescan=true projde všechny stránky znovu a doplní obrázky/překlasifikuje všechny inzeráty.',
    schema: {
      enabledPlatforms: z.array(z.string()).max(10).optional().describe('Platformy; výchozí jen bazos_cz.'),
      fullRescan: z.boolean().optional().describe('true = plný rescan bez checkpointů (doplní obrázky a překlasifikuje všechny inzeráty); výchozí false = inkrementální.'),
      scrapingOptions: z.record(z.string(), z.unknown()).optional().describe('Volby scrapování (maxAdsPerTypePerBrand apod.).'),
      ...idem,
    },
    handler: withIdempotency('inzerty_scrape_start', async (a) => {
      rateLimit('inzerty_scrape_start', 12);
      const multi = Array.isArray(a.enabledPlatforms) && (a.enabledPlatforms.length > 1 || a.enabledPlatforms[0] !== 'bazos_cz');
      const scrapingOptions = { ...(a.scrapingOptions ?? {}), fullRescan: a.fullRescan === true || (a.scrapingOptions as any)?.fullRescan === true };
      const body = { enabledPlatforms: a.enabledPlatforms, selectors: DEFAULT_SELECTORS, scrapingOptions, fullRescan: scrapingOptions.fullRescan };
      return startJobTool('scrape', body, async (ctx) => {
        await ctx.progress(5, 'Scrapování spuštěno…');
        const result = multi
          ? await runScrapeMulti(body, ctx.progress, ctx.isCancelled)
          : await scrapeAllBrands(DEFAULT_SELECTORS, body.scrapingOptions);
        await ctx.progress(95, 'Scrapování dokončeno.');
        return result;
      });
    }),
  },
  {
    name: 'inzerty_compare_start', risk: 'W',
    description: 'Spustí porovnávání nabídek a poptávek (hledání shod) jako job na pozadí. Vrací jobId.',
    schema: {
      comparisonMethod: z.enum(['auto', 'ollama', 'local-keyword']).optional(),
      hideResolved: z.boolean().optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_compare_start', async (a) =>
      startJobTool('compare', a, async (ctx) => {
        await ctx.progress(5, 'Porovnávání spuštěno…');
        const result = await findMatches({
          comparisonMethod: a.comparisonMethod ?? 'auto',
          filterRules: {},
          hideResolved: a.hideResolved !== false,
        });
        await ctx.progress(95, 'Porovnávání dokončeno.');
        return { message: result.message, summary: result.summary, count: Array.isArray(result.data) ? result.data.length : undefined };
      })),
  },
  {
    name: 'inzerty_priority_recalculate_start', risk: 'W',
    description: 'Spustí přepočet priorit všech shod jako job na pozadí. Vrací jobId.',
    schema: { ...idem },
    handler: withIdempotency('inzerty_priority_recalculate_start', async () =>
      startJobTool('recalculate', {}, async (ctx) => {
        await ctx.progress(10, 'Přepočet priorit…');
        return recalculateAllPriorities();
      })),
  },
  {
    name: 'inzerty_automation_run_all', risk: 'W',
    description: 'Spustí automatizační pipeline pro jednu shodu (priorita, fraud, vyjednávání, schůzka, notifikace do GUI) jako job. S dry_run=true jen spočítá kroky bez zápisů a vrátí výsledek rovnou.',
    schema: {
      matchKey,
      match: z.record(z.string(), z.unknown()).describe('Objekt shody s offer/demand (z inzerty_matches_list/get).'),
      dry_run: z.boolean().optional().describe('True = bez zápisů, výsledek rovnou (ne job).'),
      ...idem,
    },
    handler: withIdempotency('inzerty_automation_run_all', async (a) => {
      if (a.dry_run) return runAutomationPipeline({ matchKey: a.matchKey, match: a.match }, { dryRun: true });
      return startJobTool('automation', { matchKey: a.matchKey }, async (ctx) => {
        await ctx.progress(10, 'Automatizace spuštěna…');
        const result = await runAutomationPipeline({ matchKey: a.matchKey, match: a.match });
        await ctx.progress(95, 'Automatizace dokončena.');
        return result;
      });
    }),
  },
  {
    name: 'inzerty_jobs_cancel', risk: 'W',
    description: 'Požádá o kooperativní zrušení běžícího jobu (zastaví se mezi kroky).',
    schema: { jobId: z.string().min(1), ...idem },
    handler: withIdempotency('inzerty_jobs_cancel', async (a) => {
      const ok = await cancelJob(a.jobId);
      if (!ok) throw notFoundError('Job nelze zrušit (neexistuje nebo už skončil).');
      return { success: true, jobId: a.jobId };
    }),
  },
  // --- Shody, meta, obchody, follow-upy ---
  {
    name: 'inzerty_matches_mark_seen', risk: 'W',
    description: 'Označí shody jako viděné (nebudou se hlásit jako nové).',
    schema: { matchKeys: z.array(matchKey).min(1).max(200), ...idem },
    handler: withIdempotency('inzerty_matches_mark_seen', async (a) => ({
      success: true, count: await markMatchesAsSeen(a.matchKeys),
    })),
  },
  {
    name: 'inzerty_matches_bulk_update', risk: 'W',
    description: 'Hromadně nastaví shodám resolved/status/priority v metadatech.',
    schema: {
      matchKeys: z.array(matchKey).min(1).max(200),
      resolved: z.boolean().optional(),
      status: z.enum(MATCH_STATUSES).optional(),
      priority: z.enum(PRIORITIES).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_matches_bulk_update', async (a) => {
      const { matchKeys, idempotency_key: _i, ...updates } = a;
      if (!Object.keys(updates).length) throw validationError('Zadej aspoň jedno z resolved/status/priority.');
      return { success: true, updated: await bulkUpdateMatches(matchKeys, updates) };
    }),
  },
  {
    name: 'inzerty_match_meta_update', risk: 'W',
    description: 'Aktualizuje metadata shody (status, priorita, poznámka, follow-up, checklist).',
    schema: {
      matchKey,
      status: z.enum(MATCH_STATUSES).optional(),
      priority: z.enum(PRIORITIES).optional(),
      note: z.string().max(2000).optional(),
      resolved: z.boolean().optional(),
      followUpAt: z.string().optional(),
      followUpState: z.string().max(100).optional(),
      checklist: z.record(z.string(), z.unknown()).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_match_meta_update', async (a) => {
      const { idempotency_key: _i, ...meta } = a;
      await saveMatchMeta(meta);
      return { success: true, meta: await getMatchMetaByKey(a.matchKey) };
    }),
  },
  {
    name: 'inzerty_deals_set_state', risk: 'W',
    description: 'Nastaví stav obchodu pro shodu (new/contacted/negotiating/agreed/meeting_scheduled/completed/cancelled/stalled). Při contacted automaticky vytvoří follow-up +2 dny, pokud žádný otevřený neexistuje; výsledek říká followUpCreated.',
    schema: { matchKey, state: z.enum(DEAL_STATES), ...idem },
    handler: withIdempotency('inzerty_deals_set_state', async (a) => {
      const { state, autoFollowup } = await setDealStateWithAutoFollowup(a.matchKey, a.state);
      return { success: true, state, followUpCreated: autoFollowup.created, autoFollowup };
    }),
  },
  ...(['remind', 'snooze', 'claim', 'complete'] as const).map((action): ToolDef => ({
    name: `inzerty_followups_${action}`,
    risk: 'W',
    description: {
      remind: 'Odešle připomínku follow-upu do GUI (WebSocket) a označí ji jako odeslanou.',
      snooze: 'Odloží follow-up o zadaný počet hodin (výchozí 24).',
      claim: 'Převezme follow-up ke zpracování (status claimed).',
      complete: 'Dokončí follow-up (status sent).',
    }[action],
    schema: {
      matchKey,
      ...(action === 'snooze' ? { hours: z.number().min(1).max(720).optional() } : {}),
      ...idem,
    },
    handler: withIdempotency(`inzerty_followups_${action}`, async (a) => {
      const result = await followupAction(a.matchKey, action, a.hours ?? 24);
      if (!result) throw notFoundError('Follow-up pro tuto shodu neexistuje.');
      return { success: true, followup: result };
    }),
  })),

  // --- Fraud a watchlist ---
  {
    name: 'inzerty_fraud_analyze', risk: 'W',
    description: 'Provede analýzu rizika podvodu pro shodu a uloží ji (při vysokém riziku i flag/watchlist). Bez match payloadu použije data z DB.',
    schema: {
      matchKey,
      match: z.record(z.string(), z.unknown()).optional().describe('Volitelný objekt shody s offer/demand.'),
      ...idem,
    },
    handler: withIdempotency('inzerty_fraud_analyze', async (a) => {
      const analysis = await analyzeFraudForMatch(a.matchKey, a.match);
      if (!analysis) throw notFoundError('Shoda nenalezena.');
      return { analysis };
    }),
  },
  {
    name: 'inzerty_fraud_resolve', risk: 'W',
    description: 'Označí fraud flag jako vyřešený.',
    schema: { fraudId: z.number().int().positive(), ...idem },
    handler: withIdempotency('inzerty_fraud_resolve', async (a) => {
      await resolveFraudFlag(a.fraudId);
      return { success: true };
    }),
  },
  {
    name: 'inzerty_fraud_thresholds_set', risk: 'W',
    description: 'Nastaví prahy fraud analýzy (0–100).',
    schema: {
      lowRiskMax: z.number().min(0).max(100).optional(),
      mediumRiskMax: z.number().min(0).max(100).optional(),
      highRiskMax: z.number().min(0).max(100).optional(),
      criticalRiskMin: z.number().min(0).max(100).optional(),
      autoWatchlistThreshold: z.number().min(0).max(100).optional(),
      enabled: z.boolean().optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_fraud_thresholds_set', async (a) => {
      const thresholds = {
        lowRiskMax: a.lowRiskMax ?? 24, mediumRiskMax: a.mediumRiskMax ?? 49,
        highRiskMax: a.highRiskMax ?? 79, criticalRiskMin: a.criticalRiskMin ?? 80,
        autoWatchlistThreshold: a.autoWatchlistThreshold ?? 80, enabled: a.enabled ?? true,
      };
      await saveFraudThresholds(thresholds);
      return { success: true, thresholds };
    }),
  },
  {
    name: 'inzerty_watchlist_add', risk: 'W',
    description: 'Přidá prodejce na watchlist rizikových prodejců.',
    schema: {
      sellerIdentifier: z.string().min(1).max(300),
      reason: z.string().min(1).max(500),
      riskScore: z.number().min(0).max(100).optional(),
      expiresAt: z.string().optional(),
      notes: z.string().max(1000).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_watchlist_add', async (a) => {
      await addToWatchlist({
        sellerIdentifier: a.sellerIdentifier, reason: a.reason,
        riskScore: a.riskScore ?? 80, expiresAt: a.expiresAt, notes: a.notes,
      });
      return { success: true };
    }),
  },
  {
    name: 'inzerty_watchlist_remove', risk: 'W',
    description: 'Odebere prodejce z watchlistu (deaktivuje záznam).',
    schema: { sellerIdentifier: z.string().min(1).max(300), ...idem },
    handler: withIdempotency('inzerty_watchlist_remove', async (a) => {
      await removeFromWatchlist(a.sellerIdentifier);
      return { success: true };
    }),
  },

  // --- Priorita ---
  {
    name: 'inzerty_priority_calculate', risk: 'W',
    description: 'Spočítá a uloží prioritní skóre jedné shody.',
    schema: { matchKey, ...idem },
    handler: withIdempotency('inzerty_priority_calculate', async (a) => {
      const contexts = await fetchMatchContexts();
      const match = contexts.find((item) => item.matchKey === a.matchKey);
      if (!match) throw notFoundError('Shoda nenalezena.');
      const score = await getPriorityScore(match);
      await persistPriority(score);
      return { score };
    }),
  },
  {
    name: 'inzerty_priority_weights_set', risk: 'W',
    description: 'Nastaví váhy prioritního skóre v procentech (profitability/trustworthiness/urgency/marketTrend/capacity).',
    schema: {
      profitability: z.number().min(0).max(100).optional(),
      trustworthiness: z.number().min(0).max(100).optional(),
      urgency: z.number().min(0).max(100).optional(),
      marketTrend: z.number().min(0).max(100).optional(),
      capacity: z.number().min(0).max(100).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_priority_weights_set', async (a) => {
      await savePriorityWeights({
        profitability: (a.profitability ?? 30) / 100,
        trustworthiness: (a.trustworthiness ?? 25) / 100,
        urgency: (a.urgency ?? 20) / 100,
        marketTrend: (a.marketTrend ?? 15) / 100,
        capacity: (a.capacity ?? 10) / 100,
      });
      return { success: true, weights: await getPriorityWeightsResponse() };
    }),
  },
  {
    name: 'inzerty_user_capacity_set', risk: 'W',
    description: 'Nastaví kapacitu uživatele (max. aktivních obchodů, preferované značky).',
    schema: {
      maxActiveDeals: z.number().int().min(1).max(100).optional(),
      preferredBrands: z.array(z.string()).max(50).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_user_capacity_set', async (a) => {
      const current = await getUserCapacity();
      await saveUserCapacity({
        ...current,
        max_active_deals: a.maxActiveDeals ?? current.max_active_deals,
        preferred_brands: a.preferredBrands ?? current.preferred_brands,
      });
      return { success: true, capacity: await getUserCapacity() };
    }),
  },
  {
    name: 'inzerty_auto_prioritization_set', risk: 'W',
    description: 'Nastaví automatickou prioritizaci (zapnutí, prahy, řazení).',
    schema: {
      enabled: z.boolean().optional(),
      autoSortMatches: z.boolean().optional(),
      highlightTopPriority: z.boolean().optional(),
      minPriorityScore: z.number().min(0).max(100).optional(),
      notificationThreshold: z.number().min(0).max(100).optional(),
      sortOrder: z.enum(['sestupně', 'vzestupně']).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_auto_prioritization_set', async (a) => {
      const current = await getPrioritySettings();
      const settings = {
        enabled: a.enabled ?? current.enabled,
        auto_sort_matches: a.autoSortMatches ?? current.auto_sort_matches,
        highlight_top_priority: a.highlightTopPriority ?? current.highlight_top_priority,
        min_priority_score: a.minPriorityScore ?? current.min_priority_score,
        notification_threshold: a.notificationThreshold ?? current.notification_threshold,
        sort_order: a.sortOrder ?? current.sort_order,
      };
      await savePrioritySettings(settings as any);
      return { success: true, settings };
    }),
  },
  // --- Vyjednávání a zprávy (čisté výpočty = R, zápisy = W) ---
  {
    name: 'inzerty_negotiation_calculate', risk: 'R',
    description: 'Spočítá doporučenou nabídkovou cenu pro vyjednávání. Bez vedlejších efektů.',
    schema: {
      offerPrice: z.number().min(0), demandPrice: z.number().min(0),
      minProfit: z.number().min(0).optional(), marketAverage: z.number().min(0).optional(),
      urgency: z.enum(['low', 'medium', 'high']).optional(),
      daysOnMarket: z.number().min(0).optional(),
    },
    handler: async (a) => calculateNegotiation(a),
  },
  {
    name: 'inzerty_negotiation_counter', risk: 'R',
    description: 'Rozhodne o protinabídce (accept/counter/reject) pro dané ceny. Bez vedlejších efektů.',
    schema: {
      currentOffer: z.number().min(0), counterPrice: z.number().min(0),
      demandPrice: z.number().min(0), minProfit: z.number().min(0).optional(),
    },
    handler: async (a) => decideNegotiationCounter(
      a.currentOffer, a.counterPrice, a.demandPrice,
      a.minProfit ?? (await loadNegotiationSettings()).minProfit,
    ),
  },
  {
    name: 'inzerty_negotiation_analyze_message', risk: 'R',
    description: 'Analyzuje text zprávy protistrany (sentiment, záměr, navržená cena). Text zprávy je nedůvěryhodný vstup. Bez vedlejších efektů.',
    schema: { message: z.string().min(1).max(5000) },
    handler: async (a) => ({ analysis: analyzeNegotiationMessage(a.message) }),
  },
  {
    name: 'inzerty_negotiation_auto_counter', risk: 'W',
    description: 'Automaticky rozhodne o protinabídce s kontextem historie shody a rozhodnutí uloží do historie vyjednávání.',
    schema: {
      matchKey, counterPrice: z.number().min(0),
      currentOffer: z.number().min(0).optional(), demandPrice: z.number().min(0).optional(),
      minProfit: z.number().min(0).optional(), ...idem,
    },
    handler: withIdempotency('inzerty_negotiation_auto_counter', async (a) => {
      const response = await decideNegotiationCounter(
        a.currentOffer ?? a.counterPrice, a.counterPrice, a.demandPrice ?? a.counterPrice,
        a.minProfit ?? (await loadNegotiationSettings()).minProfit,
        await getNegotiationContext(a.matchKey),
      );
      await saveNegotiationHistory(a.matchKey, response.action, response.counterPrice, response.message, true);
      return response;
    }),
  },
  {
    name: 'inzerty_negotiation_save', risk: 'W',
    description: 'Uloží záznam vyjednávání pro shodu.',
    schema: {
      matchKey,
      offerPrice: z.number().min(0).optional(), counterPrice: z.number().min(0).optional(),
      finalPrice: z.number().min(0).optional(),
      status: z.enum(['pending', 'accepted', 'rejected', 'counter', 'cancelled']).optional(),
      aiSuggested: z.boolean().optional(),
      patternType: z.string().max(100).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_negotiation_save', async (a) => {
      await saveNegotiation({
        matchKey: a.matchKey, offerPrice: a.offerPrice, counterPrice: a.counterPrice,
        finalPrice: a.finalPrice, status: (a.status ?? 'pending') as any, aiSuggested: !!a.aiSuggested,
      });
      if (a.patternType) {
        await updatePatternUsage(a.patternType, ['accepted', 'counter'].includes(a.status ?? ''));
      }
      return { success: true };
    }),
  },
  {
    name: 'inzerty_negotiation_settings_set', risk: 'W',
    description: 'Nastaví pravidla vyjednávání (min. zisk, max. sleva, prahy automatiky).',
    schema: {
      enabled: z.boolean().optional(), minProfit: z.number().min(0).optional(),
      maxDiscountPercent: z.number().min(0).max(100).optional(),
      autoAcceptThreshold: z.number().min(0).optional(),
      maxAutoNegotiations: z.number().int().min(0).optional(),
      requireManualFinal: z.boolean().optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_negotiation_settings_set', async (a) => {
      const current = await loadNegotiationSettings();
      const settings = {
        enabled: a.enabled ?? current.enabled,
        minProfit: a.minProfit ?? current.minProfit,
        maxDiscountPercent: a.maxDiscountPercent ?? current.maxDiscountPercent,
        autoAcceptThreshold: a.autoAcceptThreshold ?? current.autoAcceptThreshold,
        maxAutoNegotiations: a.maxAutoNegotiations ?? current.maxAutoNegotiations,
        requireManualFinal: a.requireManualFinal ?? current.requireManualFinal,
      };
      await saveNegotiationSettings(settings);
      return { success: true, settings };
    }),
  },
  {
    name: 'inzerty_message_generate', risk: 'R',
    description: 'Vygeneruje návrh zprávy protistraně (Ollama, jinak šablonový fallback označený source). Nic neodesílá ani neukládá; odeslání je vždy na uživateli.',
    schema: {
      match: z.record(z.string(), z.unknown()).describe('Objekt shody s offer.title a demand.title.'),
      side: z.enum(['seller', 'buyer']),
      channel: z.enum(['bazos', 'sms', 'email']).optional(),
      userStyle: z.enum(['formal', 'friendly', 'direct']).optional(),
      signature: z.string().max(500).optional(),
    },
    handler: async (a) => {
      if (!a.match?.offer?.title || !a.match?.demand?.title) {
        throw validationError('match s offer.title a demand.title je povinný.');
      }
      const result = await generateAIMessage({
        match: a.match, side: a.side, channel: a.channel ?? 'bazos',
        previousMessages: [], userStyle: a.userStyle ?? 'friendly',
      });
      const text = a.signature ? `${result.text}\n\n${a.signature}` : result.text;
      return { message: text, subject: result.subject, reasoning: result.reasoning, source: result.source ?? 'fallback' };
    },
  },
  {
    name: 'inzerty_templates_set', risk: 'W',
    description: 'Uloží šablonu zprávy pro kanál a stranu (bazos/sms/email × seller/buyer).',
    schema: {
      channel: z.enum(['bazos', 'sms', 'email']), side: z.enum(['seller', 'buyer']),
      template: z.string().min(1).max(5000),
      name: z.string().max(100).optional(), subject: z.string().max(300).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_templates_set', async (a) => {
      await saveMessageTemplate({
        name: a.name || 'default', channel: a.channel, side: a.side,
        subject: a.subject, body: a.template, isDefault: true,
      } as any);
      return { success: true };
    }),
  },
  {
    name: 'inzerty_conversations_add', risk: 'W',
    description: 'Přidá zprávu do historie konverzace shody (jen záznam, nic neodesílá).',
    schema: {
      matchKey, message: z.string().min(1).max(5000),
      sender: z.enum(['user', 'counterpart']),
      channel: z.enum(['bazos', 'sms', 'email']).optional(),
      isAiGenerated: z.boolean().optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_conversations_add', async (a) => {
      await saveMatchMeta({ matchKey: a.matchKey });
      await saveConversation({
        matchKey: a.matchKey, message: a.message, sender: a.sender,
        channel: a.channel ?? 'bazos', isAiGenerated: !!a.isAiGenerated,
      });
      const history = await getConversationHistory(a.matchKey);
      return { success: true, count: Array.isArray(history) ? history.length : undefined };
    }),
  },

  // --- Schůzky a kalendář ---
  {
    name: 'inzerty_meeting_schedule', risk: 'W',
    description: 'Naplánuje schůzku pro shodu (kalendářní událost + stav obchodu meeting_scheduled).',
    schema: {
      matchKey, place: z.string().min(1).max(300),
      startAt: z.string().describe('ISO datum a čas začátku.'),
      address: z.string().max(300).optional(), description: z.string().max(1000).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_meeting_schedule', async (a) => {
      if (Number.isNaN(Date.parse(a.startAt))) throw validationError('startAt musí být platné datum.');
      const endAt = new Date(new Date(a.startAt).getTime() + 60 * 60 * 1000).toISOString();
      await initDealState(a.matchKey);
      const event = {
        matchKey: a.matchKey, eventType: 'meeting' as const,
        title: `Předání - ${a.place}`, description: a.description || '',
        location: a.address || a.place, startAt: a.startAt, endAt,
        reminderMinutes: 30, status: 'confirmed' as const, icalData: '',
      };
      event.icalData = generateICal(event);
      await saveCalendarEvent(event);
      await updateDealState(a.matchKey, 'meeting_scheduled', { scheduledAt: a.startAt, location: event.location });
      return { success: true, event, dealState: await getDealState(a.matchKey) };
    }),
  },
  {
    name: 'inzerty_meeting_remind', risk: 'W',
    description: 'Odešle připomínku schůzky do GUI (WebSocket) a potvrdí událost.',
    schema: { matchKey, ...idem },
    handler: withIdempotency('inzerty_meeting_remind', async (a) => {
      const event = await getCalendarEvent(a.matchKey);
      if (!event) throw notFoundError('Schůzka pro tuto shodu neexistuje.');
      await updateCalendarEventStatus(a.matchKey, 'confirmed');
      wsService.broadcast({
        type: 'meeting_reminder', title: 'Připomínka schůzky',
        message: `Schůzka pro ${a.matchKey}`, timestamp: new Date().toISOString(),
        priority: 'medium', data: { matchKey: a.matchKey, meetingTime: event.start_at },
      });
      return { success: true, event };
    }),
  },
  ...(['cancel', 'complete'] as const).map((action): ToolDef => ({
    name: `inzerty_meeting_${action}`,
    risk: 'W',
    description: action === 'cancel'
      ? 'Zruší schůzku i obchod (stav cancelled).'
      : 'Dokončí schůzku i obchod (stav completed).',
    schema: { matchKey, ...idem },
    handler: withIdempotency(`inzerty_meeting_${action}`, async (a) => {
      await initDealState(a.matchKey);
      const status = action === 'cancel' ? 'cancelled' : 'completed';
      await updateCalendarEventStatus(a.matchKey, status);
      await updateDealState(a.matchKey, status);
      return { success: true, event: await getCalendarEvent(a.matchKey), dealState: await getDealState(a.matchKey) };
    }),
  })),
  {
    name: 'inzerty_meeting_feedback_add', risk: 'W',
    description: 'Uloží zpětnou vazbu ze schůzky a podle hodnocení nastaví stav obchodu (případně naplánuje follow-up).',
    schema: {
      matchKey, rating: z.number().min(1).max(5),
      feedbackText: z.string().max(2000).optional(),
      wouldMeetAgain: z.boolean().optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_meeting_feedback_add', async (a) => {
      const wouldMeetAgain = a.wouldMeetAgain ?? true;
      await saveMeetingFeedback({
        matchKey: a.matchKey, rating: a.rating,
        feedbackText: a.feedbackText || '', wouldMeetAgain,
      });
      await initDealState(a.matchKey);
      if (wouldMeetAgain) {
        await scheduleFollowup({
          matchKey: a.matchKey,
          scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          templateType: a.rating >= 4 ? 'gentle_reminder' : 'final_check',
          channel: 'email', isAiGenerated: true,
        });
      }
      await updateDealState(a.matchKey, a.rating >= 4 ? 'completed' : 'stalled');
      return { success: true, feedback: await getMeetingFeedback(a.matchKey), dealState: await getDealState(a.matchKey) };
    }),
  },
  {
    name: 'inzerty_calendar_create', risk: 'W',
    description: 'Vytvoří kalendářní událost pro shodu.',
    schema: {
      matchKey, startAt: z.string(), endAt: z.string().optional(),
      title: z.string().max(300).optional(), description: z.string().max(1000).optional(),
      location: z.string().max(300).optional(),
      eventType: z.string().max(50).optional(),
      reminderMinutes: z.number().int().min(0).max(10080).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_calendar_create', async (a) => {
      if (Number.isNaN(Date.parse(a.startAt))) throw validationError('startAt musí být platné datum.');
      const payload = {
        matchKey: a.matchKey, eventType: (a.eventType || 'meeting') as any,
        title: a.title || 'Schůzka', description: a.description || '',
        location: a.location || '', startAt: a.startAt, endAt: a.endAt,
        reminderMinutes: a.reminderMinutes ?? 30, status: 'scheduled' as const, icalData: '',
      };
      payload.icalData = generateICal(payload);
      await saveMatchMeta({ matchKey: a.matchKey });
      await saveCalendarEvent(payload);
      return { success: true, event: payload };
    }),
  },
  {
    name: 'inzerty_calendar_status_set', risk: 'W',
    description: 'Nastaví stav kalendářní události (scheduled/confirmed/completed/cancelled).',
    schema: {
      matchKey, status: z.enum(['scheduled', 'confirmed', 'completed', 'cancelled']), ...idem,
    },
    handler: withIdempotency('inzerty_calendar_status_set', async (a) => {
      await updateCalendarEventStatus(a.matchKey, a.status);
      return { success: true, event: await getCalendarEvent(a.matchKey) };
    }),
  },
  // --- Nastavení a integrace ---
  {
    name: 'inzerty_settings_set', risk: 'W',
    description: 'Uloží nastavení aplikace (model Ollamy a/nebo config; tajemství se z configu odstraňují).',
    schema: {
      ollamaModel: z.string().max(100).optional(),
      config: z.record(z.string(), z.unknown()).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_settings_set', async (a) => applySettings(a)),
  },
  {
    name: 'inzerty_ollama_toggle', risk: 'W',
    description: 'Spustí nebo zastaví lokální Ollama server.',
    schema: { action: z.enum(['start', 'stop']), ...idem },
    handler: withIdempotency('inzerty_ollama_toggle', async (a) => {
      if (a.action === 'start') {
        if (await ollamaManager.checkStatus()) return { message: 'Ollama již běží.', status: true };
        if (!ollamaManager.isLocal()) return { message: 'Nelze spustit vzdálený Ollama.', status: false };
        ollamaManager.start().catch(() => undefined);
        return { message: 'Ollama se spouští…', status: false };
      }
      return ollamaManager.stop();
    }),
  },
  {
    name: 'inzerty_alerts_config_set', risk: 'W',
    description: 'Nastaví konfiguraci alertů (Telegram/Discord/e-mail webhook, prahy). Maskované hodnoty tajemství se nepřepíší. Výsledek vrací tajemství jen maskovaná.',
    schema: {
      telegramBotToken: z.string().max(300).optional(), telegramChatId: z.string().max(100).optional(),
      emailWebhookUrl: z.string().max(500).optional(), discordWebhookUrl: z.string().max(500).optional(),
      minProfit: z.number().optional(), minScore: z.number().min(0).max(100).optional(),
      enabled: z.boolean().optional(), autoSendAfterCompare: z.boolean().optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_alerts_config_set', async (a) => {
      const { idempotency_key: _i, ...body } = a;
      const result = await applyAlertsConfig(body);
      if ('error' in result) throw new McpToolError('external_service_failed', 'external', String(result.error), 'Ověř dostupnost externí služby a její konfiguraci, pak to zkus znovu.', true);
      return { success: true, config: result.config };
    }),
  },
  {
    name: 'inzerty_alerts_test', risk: 'X',
    description: 'Odešle testovací alert na všechny nastavené kanály (Telegram/Discord/e-mail webhook). EXTERNÍ DOPAD: skutečné odeslání zpráv. Rate limit 10/h.',
    schema: { ...idem },
    handler: withIdempotency('inzerty_alerts_test', async () => {
      rateLimit('inzerty_alerts_test', 10);
      const results = await sendTestAlert();
      const sent = results.filter((r) => r.ok).length;
      if (sent === 0) throw new McpToolError('external_service_failed', 'external', 'Testovací alert se nepodařilo odeslat na žádný kanál.', 'Ověř konfiguraci alert kanálů (inzerty_alerts_config_get) a dostupnost služeb.', true);
      return { success: true, sent, channels: results };
    }),
  },
  {
    name: 'inzerty_alerts_notify', risk: 'X',
    description: 'Pošle alert o TOP shodách nad prahy zisku/skóre na nastavené kanály. EXTERNÍ DOPAD: skutečné odeslání zpráv. Rate limit 20/h.',
    schema: {
      matches: z.array(z.record(z.string(), z.unknown())).max(100)
        .describe('Shody s arbitrageScore a overallScore (z prioritního dashboardu).'),
      minProfit: z.number().optional(), minScore: z.number().min(0).max(100).optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_alerts_notify', async (a) => {
      rateLimit('inzerty_alerts_notify', 20);
      return notifyTopMatches(a.matches, a.minProfit, a.minScore);
    }),
  },
  {
    name: 'inzerty_email_settings_set', risk: 'W',
    description: 'Nastaví SMTP konfiguraci e-mailů. Maskované heslo se nepřepíše; výsledek vrací heslo jen maskované.',
    schema: {
      smtpHost: z.string().max(300).optional(), smtpPort: z.number().int().min(1).max(65535).optional(),
      smtpUser: z.string().max(300).optional(), smtpPass: z.string().max(300).optional(),
      smtpSecure: z.boolean().optional(), fromEmail: z.string().max(300).optional(),
      fromName: z.string().max(200).optional(), enabled: z.boolean().optional(),
      ...idem,
    },
    handler: withIdempotency('inzerty_email_settings_set', async (a) => {
      const { idempotency_key: _i, ...body } = a;
      const result = await applyEmailSettings(body);
      if ('error' in result) throw new McpToolError('external_service_failed', 'external', String(result.error), 'Ověř dostupnost externí služby a její konfiguraci, pak to zkus znovu.', true);
      return { success: true, settings: result.settings };
    }),
  },
  {
    name: 'inzerty_email_templates_set', risk: 'W',
    description: 'Uloží e-mailovou šablonu (jméno, předmět, tělo).',
    schema: {
      name: z.string().min(1).max(100), subject: z.string().max(300),
      body: z.string().max(10000), ...idem,
    },
    handler: withIdempotency('inzerty_email_templates_set', async (a) => {
      await saveEmailTemplate({ name: a.name, subject: a.subject, body: a.body });
      return { success: true };
    }),
  },
  {
    name: 'inzerty_email_send', risk: 'X',
    description: 'Odešle e-mail přes nastavené SMTP. EXTERNÍ DOPAD: skutečný e-mail příjemci. Rate limit 10/h. Před odesláním vždy ověř příjemce a text s uživatelem.',
    schema: {
      recipientEmail: z.string().email(), subject: z.string().min(1).max(300),
      body: z.string().min(1).max(20000), ...idem,
    },
    handler: withIdempotency('inzerty_email_send', async (a) => {
      rateLimit('inzerty_email_send', 10);
      const result = await sendEmailNow(a.recipientEmail, a.subject, a.body);
      if (!result.ok) throw new McpToolError('external_service_failed', 'external', result.error || 'Odeslání e-mailu selhalo.', 'Ověř SMTP nastavení a dostupnost poštovního serveru.', true);
      return { success: true, sent: true };
    }),
  },
  {
    name: 'inzerty_export_sheets_config_set', risk: 'W',
    description: 'Nastaví export do Google Sheets (Apps Script webhook). Maskované hodnoty se nepřepíší; výsledek vrací tajemství jen maskovaná.',
    schema: {
      apiKey: z.string().max(300).optional(), spreadsheetId: z.string().max(200).optional(),
      sheetName: z.string().max(100).optional(), webhookUrl: z.string().max(500).optional(),
      useWebhook: z.boolean().optional(), ...idem,
    },
    handler: withIdempotency('inzerty_export_sheets_config_set', async (a) => {
      const { idempotency_key: _i, ...body } = a;
      const result = await applySheetsConfig(body);
      if ('error' in result) throw new McpToolError('external_service_failed', 'external', String(result.error), 'Ověř dostupnost externí služby a její konfiguraci, pak to zkus znovu.', true);
      return { success: true, config: result.config };
    }),
  },
  {
    name: 'inzerty_export_csv', risk: 'W',
    description: 'Vyexportuje shody jako CSV text (s ochranou proti formula injection). Nic neodesílá ven.',
    schema: { limit: z.number().int().min(1).max(500).optional(), ...idem },
    handler: withIdempotency('inzerty_export_csv', async (a) => {
      const rows = await exportRows(a.limit ?? 100);
      return { success: true, count: rows.length, csv: rowsToCsv(rows) };
    }),
  },
  {
    name: 'inzerty_export_json', risk: 'W',
    description: 'Vyexportuje shody jako JSON řádky. Nic neodesílá ven.',
    schema: { limit: z.number().int().min(1).max(500).optional(), ...idem },
    handler: withIdempotency('inzerty_export_json', async (a) => {
      const rows = await exportRows(a.limit ?? 100);
      return { success: true, count: rows.length, rows };
    }),
  },
  {
    name: 'inzerty_export_sheets', risk: 'X',
    description: 'Vyexportuje shody do Google Sheets přes nastavený Apps Script webhook. EXTERNÍ DOPAD: zápis do tabulky uživatele. Bez webhooku poctivě selže (přímé Sheets API vyžaduje OAuth). Rate limit 10/h.',
    schema: { limit: z.number().int().min(1).max(500).optional(), ...idem },
    handler: withIdempotency('inzerty_export_sheets', async (a) => {
      rateLimit('inzerty_export_sheets', 10);
      return exportRowsToSheets(await exportRows(a.limit ?? 100));
    }),
  },
  {
    name: 'inzerty_backup_create', risk: 'W',
    description: 'Vytvoří zálohu SQLite databáze do složky backups na notebooku.',
    schema: { ...idem },
    handler: withIdempotency('inzerty_backup_create', async () => {
      const dest = await backupSqliteDb();
      if (!dest) throw new McpToolError('not_configured', 'configuration', 'Zálohu nelze vytvořit (chybějící soubor DB).', 'Ověř, že SQLite databáze existuje a backend má právo zápisu do backend/backups.');
      return { success: true, backup: dest.split('/').pop() };
    }),
  },

  // --- Vzdálená aktualizace backendu (X, dvoufázově jako D) ---
  {
    name: 'inzerty_system_update', risk: 'X',
    description: 'Aktualizuje backend na notebooku: git pull --ff-only větve main, případně npm install v backendu (jen při změně závislostí) a restart služby inzerty-backend. EXTERNÍ DOPAD: stažení kódu z GitHubu a restart backendu (krátký výpadek). Dvoufázově: bez confirm_token jen dry_run (aktuální a dostupný commit, nové commity, jestli bude restart) a vrátí token; confirm musí nést expectedCommit = availableCommit z dry_run, hash se ověří před stažením i po něm a při neshodě se nerestartuje. Při lokálních změnách v repu se odmítne, nic nepřepisuje. POZOR: volat jen na výslovný pokyn uživatele, dry_run výsledek mu nejdřív ukázat a confirm až po jeho souhlasu. Po restartu ověřit inzerty_health (verze/commit a uptime).',
    schema: {
      ...confirmArg,
      expectedCommit: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/).optional()
        .describe('Hash schváleného commitu z dry_run (availableCommit). Při confirm povinný; bez něj nebo s jiným hashem se aktualizace odmítne.'),
    },
    handler: async (a) => {
      rateLimit('inzerty_system_update', 12);
      const instruction = 'Nic nebylo aktualizováno. Ukaž uživateli nové commity a po jeho souhlasu zavolej nástroj znovu s confirm_token a expectedCommit z tohoto dry_run. Token platí 5 minut a je jednorázový.';
      if (!a?.confirm_token) {
        const preview = await previewSystemUpdate();
        return twoPhase('inzerty_system_update',
          { expectedCommit: preview.availableCommit },
          async () => ({ ...preview }),
          async () => runSystemUpdate(preview.availableCommit),
          instruction);
      }
      const run = () => twoPhase('inzerty_system_update', a,
        async () => ({}),
        async () => runSystemUpdate(a.expectedCommit),
        instruction);
      // Idempotence jen pro provedení; dry_run token se nesmí cachovat.
      return withIdempotency('inzerty_system_update', run)(a);
    },
  },

  // --- Destruktivní (D, dvoufázově, jen admin scope) ---
  {
    name: 'inzerty_database_clear', risk: 'D',
    description: 'DESTRUKTIVNÍ: vymaže celou databázi (inzeráty, shody, metadata, nastavení). Předem vytvoří zálohu SQLite. Dvoufázově: bez confirm_token jen dry_run s popisem dopadu.',
    schema: { ...confirmArg },
    handler: async (a) => twoPhase('inzerty_database_clear', a,
      async () => 'Vymaže VŠECHNA data v databázi Inzerty. Před mazáním vznikne záloha SQLite ve složce backups.',
      async () => {
        const backup = await backupSqliteDb();
        await clearDatabase();
        return { success: true, message: 'Databáze byla vymazána.', backup: backup ? backup.split('/').pop() : null };
      }),
  },
  {
    name: 'inzerty_logs_clear', risk: 'D',
    description: 'DESTRUKTIVNÍ: vymaže runtime logy. Dvoufázově přes confirm_token.',
    schema: { ...confirmArg },
    handler: async (a) => twoPhase('inzerty_logs_clear', a,
      async () => 'Vymaže všechny runtime logy (audit log zůstává).',
      async () => {
        await runQuery('DELETE FROM runtime_logs', [], 'DELETE FROM runtime_logs', []);
        return { success: true };
      }),
  },
  {
    name: 'inzerty_checkpoints_reset', risk: 'D',
    description: 'DESTRUKTIVNÍ: resetuje checkpointy scrapování (všechny, nebo jeden brand+adType) — příští scrape projde inzeráty znovu. Předem záloha. Dvoufázově přes confirm_token.',
    schema: {
      brand: z.string().max(100).optional(), adType: z.string().max(50).optional(),
      ...confirmArg,
    },
    handler: async (a) => twoPhase('inzerty_checkpoints_reset', a,
      async () => a.brand && a.adType
        ? `Smaže checkpoint ${a.brand}/${a.adType}. Předem vznikne záloha DB.`
        : 'Smaže VŠECHNY checkpointy scrapování. Předem vznikne záloha DB.',
      async () => {
        const backup = await backupSqliteDb();
        if (a.brand && a.adType) await deleteCheckpoint(a.brand, a.adType);
        else await clearAllCheckpoints();
        return { success: true, backup: backup ? backup.split('/').pop() : null };
      }),
  },
  {
    name: 'inzerty_calendar_delete', risk: 'D',
    description: 'DESTRUKTIVNÍ: smaže kalendářní událost shody. Dvoufázově přes confirm_token.',
    schema: { matchKey, ...confirmArg },
    handler: async (a) => twoPhase('inzerty_calendar_delete', a,
      async () => {
        const event = await getCalendarEvent(a.matchKey);
        if (!event) throw notFoundError('Událost nenalezena.');
        return `Smaže událost „${event.title}“ (${event.start_at}) pro ${a.matchKey}.`;
      },
      async () => {
        await deleteCalendarEvent(a.matchKey);
        return { success: true };
      }),
  },
];
