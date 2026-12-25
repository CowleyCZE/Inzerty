/**
 * Fáze 5: akceptační matice REST cesta → MCP nástroj.
 * Test selže, když přibude REST endpoint bez MCP nástroje (nebo bez
 * výslovné výjimky s důvodem), a když nástroj z matice neexistuje.
 * Matice pro člověka je v docs/mcp-akceptace.md.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTools } from './mcp/read-tools.js';
import { writeTools, __resetRateLimitsForTests } from './mcp/write-tools.js';
import { McpToolError, classifyError, toolErrorResult } from './mcp/errors.js';
import { initDb } from './database.js';
import { closeDbConnections } from './database/connection.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Mount prefixy z routes/index.ts. */
const MOUNTS: Record<string, string> = {
  'ads.routes.ts': '/ads', 'ai.routes.ts': '/ai', 'alerts.routes.ts': '/alerts',
  'analytics.routes.ts': '/analytics', 'automation.routes.ts': '/automation',
  'calendar.routes.ts': '/calendar', 'checkpoints.routes.ts': '/checkpoints',
  'conversations.routes.ts': '/conversations', 'database.routes.ts': '/database',
  'deals.routes.ts': '/deals', 'digest.routes.ts': '/digest', 'email.routes.ts': '/email', 'export.routes.ts': '/export',
  'followups.routes.ts': '/followups', 'fraud.routes.ts': '/fraud',
  'jobs.routes.ts': '/jobs', 'logs.routes.ts': '/logs',
  'match-meta.routes.ts': '/match-meta', 'matches.routes.ts': '/matches',
  'meeting.routes.ts': '/meeting', 'negotiation.routes.ts': '/negotiation',
  'ollama.routes.ts': '/ollama', 'priority.routes.ts': '/priority', 'pricing.routes.ts': '/pricing',
  'reports.routes.ts': '/reports', 'scraping.routes.ts': '/scrape-all',
  'settings.routes.ts': '/settings', 'templates.routes.ts': '/templates',
};

/** REST cesta → MCP nástroj (nebo null + důvod výjimky). */
export const ROUTE_TO_TOOL: Record<string, string | null> = {
  'GET /health': 'inzerty_health',
  'POST /mcp': null, // samotný MCP endpoint
  'GET /ws/stats': null, // interní WS diagnostika GUI
  'POST /ws/test': null, // jen mimo produkci, test GUI
  'GET /ads/': 'inzerty_ads_list',
  'GET /ads/:id': 'inzerty_ads_get',
  'GET /ads/price-history': 'inzerty_ads_price_history',
  'GET /ads/duplicates': 'inzerty_ads_duplicates',
  'POST /ai/generate-message': 'inzerty_message_generate',
  'GET /alerts/config': 'inzerty_alerts_config_get',
  'POST /alerts/config': 'inzerty_alerts_config_set',
  'POST /alerts/test': 'inzerty_alerts_test',
  'POST /alerts/notify': 'inzerty_alerts_notify',
  'GET /analytics/': 'inzerty_analytics_overview',
  'GET /analytics/period/:days': 'inzerty_analytics_period',
  'POST /automation/run-all': 'inzerty_automation_run_all',
  'POST /calendar/event': 'inzerty_calendar_create',
  'GET /calendar/event/:matchKey': 'inzerty_calendar_event_get',
  'GET /calendar/upcoming': 'inzerty_calendar_list',
  'GET /calendar/export/:matchKey': 'inzerty_calendar_export_ical',
  'POST /calendar/event/:matchKey/status': 'inzerty_calendar_status_set',
  'DELETE /calendar/event/:matchKey': 'inzerty_calendar_delete',
  'GET /checkpoints/': 'inzerty_checkpoints_list',
  'POST /checkpoints/reset': 'inzerty_checkpoints_reset',
  'GET /conversations/history': 'inzerty_conversations_list',
  'POST /conversations/': 'inzerty_conversations_add',
  'GET /conversations/:matchKey': 'inzerty_conversations_get',
  'POST /conversations/:matchKey': 'inzerty_conversations_add',
  'POST /database/clear': 'inzerty_database_clear',
  'GET /deals/pipeline': 'inzerty_deals_pipeline',
  'GET /deals/pipeline-board': 'inzerty_deals_pipeline',
  'GET /deals/overview': 'inzerty_deals_overview',
  'GET /deals/:matchKey/state': 'inzerty_deals_get_state',
  'POST /deals/:matchKey/state': 'inzerty_deals_set_state',
  'GET /digest/summary': 'inzerty_digest_summary',
  'GET /email/settings': 'inzerty_email_settings_get',
  'POST /email/settings': 'inzerty_email_settings_set',
  'GET /email/templates': 'inzerty_email_templates_list',
  'POST /email/templates': 'inzerty_email_templates_set',
  'POST /email/send': 'inzerty_email_send',
  'POST /export/csv': 'inzerty_export_csv',
  'GET /export/sheets/config': 'inzerty_export_sheets_config_get',
  'POST /export/sheets/config': 'inzerty_export_sheets_config_set',
  'POST /export/sheets': 'inzerty_export_sheets',
  'POST /export/sheets/webhook': 'inzerty_export_sheets',
  'GET /followups/': 'inzerty_followups_list',
  'GET /followups/summary': 'inzerty_followups_summary',
  'POST /followups/:matchKey/remind': 'inzerty_followups_remind',
  'POST /followups/:matchKey/snooze': 'inzerty_followups_snooze',
  'POST /followups/:matchKey/claim': 'inzerty_followups_claim',
  'POST /followups/:matchKey/complete': 'inzerty_followups_complete',
  'POST /fraud/analyze-full': 'inzerty_fraud_analyze',
  'POST /fraud/analyze/:matchKey': 'inzerty_fraud_analyze',
  'GET /fraud/flags': 'inzerty_fraud_flags_list',
  'POST /fraud/resolve/:fraudId': 'inzerty_fraud_resolve',
  'GET /fraud/report': 'inzerty_fraud_report',
  'GET /fraud/history': 'inzerty_fraud_history',
  'GET /fraud/history/:matchKey': 'inzerty_fraud_history',
  'GET /fraud/thresholds': 'inzerty_fraud_thresholds_get',
  'POST /fraud/thresholds': 'inzerty_fraud_thresholds_set',
  'GET /fraud/seller-reputation/:sellerId': 'inzerty_seller_reputation_get',
  'GET /fraud/watchlist': 'inzerty_watchlist_list',
  'POST /fraud/watchlist': 'inzerty_watchlist_add',
  'DELETE /fraud/watchlist/:sellerId': 'inzerty_watchlist_remove',
  'POST /jobs/scrape': 'inzerty_scrape_start',
  'POST /jobs/compare': 'inzerty_compare_start',
  'POST /jobs/automation': 'inzerty_automation_run_all',
  'POST /jobs/recalculate': 'inzerty_priority_recalculate_start',
  'GET /jobs/': 'inzerty_jobs_list',
  'GET /jobs/:id': 'inzerty_jobs_get',
  'POST /jobs/:id/cancel': 'inzerty_jobs_cancel',
  'GET /events/': 'inzerty_notifications_list',
  'GET /logs/': 'inzerty_logs_list',
  'POST /logs/clear': 'inzerty_logs_clear',
  'GET /match-meta/': 'inzerty_match_meta_list',
  'POST /match-meta/': 'inzerty_match_meta_update',
  'GET /match-meta/reports/daily': 'inzerty_report_daily',
  'GET /match-meta/:matchKey': 'inzerty_match_meta_get',
  'POST /matches/compare': 'inzerty_compare_start',
  'POST /compare': 'inzerty_compare_start',
  'GET /matches/export': 'inzerty_export_json',
  'GET /matches/seen': null, // viděné klíče jsou interní stav GUI, mark_seen pokrývá zápis
  'POST /matches/mark-seen': 'inzerty_matches_mark_seen',
  'POST /matches/bulk-update': 'inzerty_matches_bulk_update',
  'GET /matches/stats': 'inzerty_matches_stats',
  'GET /matches/': 'inzerty_matches_list',
  'GET /matches/:matchKey': 'inzerty_matches_get',
  'POST /meeting/suggest': 'inzerty_meeting_suggest',
  'POST /meeting/schedule': 'inzerty_meeting_schedule',
  'GET /meeting/list': 'inzerty_meeting_list',
  'GET /meeting/feedback/:matchKey': 'inzerty_meeting_feedback_list',
  'GET /meeting/feedback-stats': 'inzerty_meeting_feedback_stats',
  'POST /meeting/feedback': 'inzerty_meeting_feedback_add',
  'POST /meeting/send-reminder': 'inzerty_meeting_remind',
  'POST /meeting/cancel/:matchKey': 'inzerty_meeting_cancel',
  'POST /meeting/complete/:matchKey': 'inzerty_meeting_complete',
  'GET /negotiation/settings': 'inzerty_negotiation_settings_get',
  'POST /negotiation/settings': 'inzerty_negotiation_settings_set',
  'GET /negotiation/stats': 'inzerty_negotiation_stats',
  'POST /negotiation/calculate': 'inzerty_negotiation_calculate',
  'POST /negotiation/counter': 'inzerty_negotiation_counter',
  'POST /negotiation/save': 'inzerty_negotiation_save',
  'GET /negotiation/history/:matchKey': 'inzerty_negotiation_history',
  'GET /negotiation/logs': 'inzerty_negotiation_logs',
  'POST /negotiation/analyze-message': 'inzerty_negotiation_analyze_message',
  'POST /negotiation/auto-counter': 'inzerty_negotiation_auto_counter',
  'POST /ollama/toggle': 'inzerty_ollama_toggle',
  'GET /ollama/status': 'inzerty_ollama_status',
  'GET /pricing/market-price': 'inzerty_market_price',
  'GET /pricing/profit-calculate': 'inzerty_profit_calculate',
  'GET /priority/weights': 'inzerty_priority_weights_get',
  'POST /priority/weights': 'inzerty_priority_weights_set',
  'GET /priority/user-capacity': 'inzerty_user_capacity_get',
  'POST /priority/user-capacity': 'inzerty_user_capacity_set',
  'GET /priority/auto-prioritization': 'inzerty_auto_prioritization_get',
  'POST /priority/auto-prioritization': 'inzerty_auto_prioritization_set',
  'GET /priority/market-trends': 'inzerty_market_trends',
  'GET /priority/historical-accuracy': 'inzerty_historical_accuracy',
  'GET /priority/dashboard': 'inzerty_priority_dashboard',
  'GET /priority/:matchKey': 'inzerty_priority_get',
  'POST /priority/calculate': 'inzerty_priority_calculate',
  'POST /priority/recalculate-all': 'inzerty_priority_recalculate_start',
  'GET /reports/daily': 'inzerty_report_daily',
  'POST /scrape-all/': 'inzerty_scrape_start',
  'POST /scrape-all/multi': 'inzerty_scrape_start',
  'POST /scrape-all-multi': 'inzerty_scrape_start',
  'GET /settings/': 'inzerty_settings_get',
  'POST /settings/': 'inzerty_settings_set',
  'GET /templates/messages': 'inzerty_templates_list',
  'POST /templates/messages': 'inzerty_templates_set',
};

const collectRoutes = (): string[] => {
  const routes = new Set<string>();
  const scan = (file: string, prefix: string) => {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:router|app)\.(get|post|put|delete|patch)\('([^']+)'/g)) {
      routes.add(`${m[1].toUpperCase()} ${prefix}${m[2]}`);
    }
  };
  scan(path.join(here, 'app.ts'), '');
  for (const [file, prefix] of Object.entries(MOUNTS)) {
    scan(path.join(here, 'routes', file), prefix);
  }
  // jobs.routes.ts obsahuje i eventsRouter mountnutý na /events
  const jobsSrc = fs.readFileSync(path.join(here, 'routes', 'jobs.routes.ts'), 'utf8');
  for (const m of jobsSrc.matchAll(/eventsRouter\.(get|post)\('([^']+)'/g)) {
    routes.add(`${m[1].toUpperCase()} /events${m[2]}`);
  }
  // přímé cesty v routes/index.ts
  const indexSrc = fs.readFileSync(path.join(here, 'routes', 'index.ts'), 'utf8');
  for (const m of indexSrc.matchAll(/router\.(get|post)\('([^']+)'/g)) {
    routes.add(`${m[1].toUpperCase()} ${m[2]}`);
  }
  return [...routes].sort();
};

describe('Fáze 5: akceptační matice REST → MCP', () => {
  it('každá REST cesta má MCP nástroj nebo výslovnou výjimku', () => {
    const routes = collectRoutes();
    const unmapped = routes.filter((r) => !(r in ROUTE_TO_TOOL));
    expect(unmapped, `Chybí mapování pro: ${unmapped.join(', ')}`).toEqual([]);
    expect(routes.length).toBeGreaterThanOrEqual(110);
  });

  it('každý nástroj z matice existuje v katalogu', () => {
    const names = new Set([...readTools, ...writeTools].map((t) => t.name));
    const missing = Object.values(ROUTE_TO_TOOL).filter((t): t is string => !!t && !names.has(t));
    expect(missing).toEqual([]);
  });

  it('každý MCP nástroj je v matici nebo je to nástroj bez REST protějšku', () => {
    const mapped = new Set(Object.values(ROUTE_TO_TOOL).filter(Boolean));
    const extra = [...readTools, ...writeTools].map((t) => t.name).filter((n) => !mapped.has(n));
    // Nástroje navíc bez přímé REST cesty (zálohy, detail šablony apod.) jsou povolené,
    // ale musí jich být málo a vědomě.
    expect(extra.length).toBeLessThanOrEqual(10);
  });
});

describe('Strukturované chyby MCP (bod 6): chybový případ pro každou kategorii R/W/X/D', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-mcp-errors-')), 'test.db',
    );
    await initDb();
  }, 60000);

  afterAll(async () => {
    await closeDbConnections();
  });

  const tool = (name: string) => {
    const found = [...readTools, ...writeTools].find((t) => t.name === name);
    if (!found) throw new Error(`nástroj ${name} neexistuje`);
    return found;
  };
  const expectToolError = async (
    name: string, args: any, code: string, category: string,
  ) => {
    const t = tool(name);
    const err = await t.handler(args, { scope: 'admin' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(McpToolError);
    const result = toolErrorResult(err, t);
    // Zpětná kompatibilita: text chyby zůstává, struktura je navíc.
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe((err as Error).message);
    expect(result.structuredContent.error).toMatchObject({
      code, category, tool: name, risk: t.risk,
    });
    expect(result.structuredContent.error.recommendedAction.length).toBeGreaterThan(0);
  };

  it('R: nenalezená shoda a neplatné argumenty', async () => {
    await expectToolError('inzerty_matches_get', { matchKey: 'neexistuje__x' }, 'not_found', 'not_found');
    await expectToolError('inzerty_ads_price_history', {}, 'invalid_arguments', 'validation');
  });

  it('W: hromadná úprava bez updates', async () => {
    await expectToolError(
      'inzerty_matches_bulk_update', { matchKeys: ['a__b'] }, 'invalid_arguments', 'validation',
    );
  });

  it('X: neplatný potvrzovací token aktualizace nic nespustí', async () => {
    __resetRateLimitsForTests();
    await expectToolError(
      'inzerty_system_update', { confirm_token: 'neplatny' },
      'confirmation_invalid', 'confirmation',
    );
  });

  it('D: neplatný potvrzovací token mazání nic nesmaže', async () => {
    await expectToolError(
      'inzerty_logs_clear', { confirm_token: 'neplatny' },
      'confirmation_invalid', 'confirmation',
    );
  });

  it('klasifikace prostých chyb z hlubších vrstev', () => {
    expect(classifyError(new Error('Rate limit nástroje x'))).toMatchObject({
      code: 'rate_limited', category: 'rate_limit', retryable: true,
    });
    expect(classifyError(new Error('Job typu scrape už běží.'))).toMatchObject({
      code: 'job_conflict', category: 'conflict',
    });
    expect(classifyError(new Error('něco neočekávaného'))).toMatchObject({
      code: 'internal_error', category: 'internal',
    });
  });

  it('čtecí seznamové nástroje mají limit/offset ve schématu', () => {
    const paged = [
      'inzerty_logs_list', 'inzerty_jobs_list', 'inzerty_backup_list',
      'inzerty_ads_list', 'inzerty_ads_price_history', 'inzerty_ads_duplicates',
      'inzerty_matches_list', 'inzerty_checkpoints_list', 'inzerty_match_meta_list',
      'inzerty_deals_pipeline', 'inzerty_deals_overview', 'inzerty_followups_list',
      'inzerty_followups_summary', 'inzerty_fraud_flags_list', 'inzerty_fraud_history',
      'inzerty_watchlist_list', 'inzerty_priority_dashboard', 'inzerty_analytics_period',
      'inzerty_negotiation_history', 'inzerty_negotiation_logs', 'inzerty_templates_list',
      'inzerty_conversations_list', 'inzerty_conversations_get', 'inzerty_meeting_list',
      'inzerty_calendar_list', 'inzerty_email_templates_list',
    ];
    for (const name of paged) {
      expect(tool(name).schema, name).toHaveProperty('limit');
      expect(tool(name).schema, name).toHaveProperty('offset');
    }
    // Kurzorové stránkování notifikací a top-N digest jsou vědomé výjimky.
    expect(tool('inzerty_notifications_list').schema).toHaveProperty('after');
    expect(tool('inzerty_digest_summary').schema).toHaveProperty('limit');
  });
});
