# Akceptační matice Inzerty: REST → MCP

Každá REST cesta backendu má MCP nástroj, nebo výslovnou výjimku.
Strojově to hlídá `backend/src/mcp-acceptance.test.ts` — nový endpoint
bez nástroje test shodí. Katalog nástrojů: `docs/mcp-tools.md`,
propojení s Muse: `docs/muse-propojeni.md`.

Bezpečnostní akceptace (testy v `backend/src/mcp.test.ts` a
`backend/src/mcp-write.test.ts`): 401 bez/špatný klíč, 403 cizí
Host/Origin, 503 produkce bez klíče, scope eskalace read/write/admin,
maskování tajemství, stránkování se stropem, dvoufázové mazání
s jednorázovým tokenem, idempotence zápisů, rate limity X nástrojů,
CSV formula injection v exportu, fallback Ollamy označený `source`,
souběžné joby stejného typu odmítnuté. E2E běží přes JSON-RPC harness
proti lokálnímu serveru s testovací DB pro protokoly 2025-03-26,
2025-06-18 a 2025-11-25.

| REST cesta | MCP nástroj |
|---|---|
| `GET /health` | `inzerty_health` |
| `POST /mcp` | — výjimka (samotný MCP endpoint) |
| `GET /ws/stats` | — výjimka (interní WS diagnostika GUI) |
| `POST /ws/test` | — výjimka (jen mimo produkci, test GUI) |
| `GET /ads/` | `inzerty_ads_list` |
| `GET /ads/:id` | `inzerty_ads_get` |
| `GET /ads/price-history` | `inzerty_ads_price_history` |
| `GET /ads/duplicates` | `inzerty_ads_duplicates` |
| `POST /ai/generate-message` | `inzerty_message_generate` |
| `GET /alerts/config` | `inzerty_alerts_config_get` |
| `POST /alerts/config` | `inzerty_alerts_config_set` |
| `POST /alerts/test` | `inzerty_alerts_test` |
| `POST /alerts/notify` | `inzerty_alerts_notify` |
| `GET /analytics/` | `inzerty_analytics_overview` |
| `GET /analytics/period/:days` | `inzerty_analytics_period` |
| `POST /automation/run-all` | `inzerty_automation_run_all` |
| `POST /calendar/event` | `inzerty_calendar_create` |
| `GET /calendar/event/:matchKey` | `inzerty_calendar_event_get` |
| `GET /calendar/upcoming` | `inzerty_calendar_list` |
| `GET /calendar/export/:matchKey` | `inzerty_calendar_export_ical` |
| `POST /calendar/event/:matchKey/status` | `inzerty_calendar_status_set` |
| `DELETE /calendar/event/:matchKey` | `inzerty_calendar_delete` |
| `GET /checkpoints/` | `inzerty_checkpoints_list` |
| `POST /checkpoints/reset` | `inzerty_checkpoints_reset` |
| `GET /conversations/history` | `inzerty_conversations_list` |
| `POST /conversations/` | `inzerty_conversations_add` |
| `GET /conversations/:matchKey` | `inzerty_conversations_get` |
| `POST /conversations/:matchKey` | `inzerty_conversations_add` |
| `POST /database/clear` | `inzerty_database_clear` |
| `GET /deals/pipeline` | `inzerty_deals_pipeline` |
| `GET /deals/pipeline-board` | `inzerty_deals_pipeline` |
| `GET /deals/overview` | `inzerty_deals_overview` |
| `GET /deals/:matchKey/state` | `inzerty_deals_get_state` |
| `POST /deals/:matchKey/state` | `inzerty_deals_set_state` |
| `GET /digest/summary` | `inzerty_digest_summary` |
| `GET /email/settings` | `inzerty_email_settings_get` |
| `POST /email/settings` | `inzerty_email_settings_set` |
| `GET /email/templates` | `inzerty_email_templates_list` |
| `POST /email/templates` | `inzerty_email_templates_set` |
| `POST /email/send` | `inzerty_email_send` |
| `POST /export/csv` | `inzerty_export_csv` |
| `GET /export/sheets/config` | `inzerty_export_sheets_config_get` |
| `POST /export/sheets/config` | `inzerty_export_sheets_config_set` |
| `POST /export/sheets` | `inzerty_export_sheets` |
| `POST /export/sheets/webhook` | `inzerty_export_sheets` |
| `GET /followups/` | `inzerty_followups_list` |
| `GET /followups/summary` | `inzerty_followups_summary` |
| `POST /followups/:matchKey/remind` | `inzerty_followups_remind` |
| `POST /followups/:matchKey/snooze` | `inzerty_followups_snooze` |
| `POST /followups/:matchKey/claim` | `inzerty_followups_claim` |
| `POST /followups/:matchKey/complete` | `inzerty_followups_complete` |
| `POST /fraud/analyze-full` | `inzerty_fraud_analyze` |
| `POST /fraud/analyze/:matchKey` | `inzerty_fraud_analyze` |
| `GET /fraud/flags` | `inzerty_fraud_flags_list` |
| `POST /fraud/resolve/:fraudId` | `inzerty_fraud_resolve` |
| `GET /fraud/report` | `inzerty_fraud_report` |
| `GET /fraud/history` | `inzerty_fraud_history` |
| `GET /fraud/history/:matchKey` | `inzerty_fraud_history` |
| `GET /fraud/thresholds` | `inzerty_fraud_thresholds_get` |
| `POST /fraud/thresholds` | `inzerty_fraud_thresholds_set` |
| `GET /fraud/seller-reputation/:sellerId` | `inzerty_seller_reputation_get` |
| `GET /fraud/watchlist` | `inzerty_watchlist_list` |
| `POST /fraud/watchlist` | `inzerty_watchlist_add` |
| `DELETE /fraud/watchlist/:sellerId` | `inzerty_watchlist_remove` |
| `POST /jobs/scrape` | `inzerty_scrape_start` |
| `POST /jobs/compare` | `inzerty_compare_start` |
| `POST /jobs/automation` | `inzerty_automation_run_all` |
| `POST /jobs/recalculate` | `inzerty_priority_recalculate_start` |
| `GET /jobs/` | `inzerty_jobs_list` |
| `GET /jobs/:id` | `inzerty_jobs_get` |
| `POST /jobs/:id/cancel` | `inzerty_jobs_cancel` |
| `GET /events/` | `inzerty_notifications_list` |
| `GET /logs/` | `inzerty_logs_list` |
| `POST /logs/clear` | `inzerty_logs_clear` |
| `GET /match-meta/` | `inzerty_match_meta_list` |
| `POST /match-meta/` | `inzerty_match_meta_update` |
| `GET /match-meta/reports/daily` | `inzerty_report_daily` |
| `GET /match-meta/:matchKey` | `inzerty_match_meta_get` |
| `POST /matches/compare` | `inzerty_compare_start` |
| `POST /compare` | `inzerty_compare_start` |
| `GET /matches/export` | `inzerty_export_json` |
| `GET /matches/seen` | — výjimka (viděné klíče jsou interní stav GUI, mark_seen pokrývá zápis) |
| `POST /matches/mark-seen` | `inzerty_matches_mark_seen` |
| `POST /matches/bulk-update` | `inzerty_matches_bulk_update` |
| `GET /matches/stats` | `inzerty_matches_stats` |
| `GET /matches/` | `inzerty_matches_list` |
| `GET /matches/:matchKey` | `inzerty_matches_get` |
| `POST /meeting/suggest` | `inzerty_meeting_suggest` |
| `POST /meeting/schedule` | `inzerty_meeting_schedule` |
| `GET /meeting/list` | `inzerty_meeting_list` |
| `GET /meeting/feedback/:matchKey` | `inzerty_meeting_feedback_list` |
| `GET /meeting/feedback-stats` | `inzerty_meeting_feedback_stats` |
| `POST /meeting/feedback` | `inzerty_meeting_feedback_add` |
| `POST /meeting/send-reminder` | `inzerty_meeting_remind` |
| `POST /meeting/cancel/:matchKey` | `inzerty_meeting_cancel` |
| `POST /meeting/complete/:matchKey` | `inzerty_meeting_complete` |
| `GET /negotiation/settings` | `inzerty_negotiation_settings_get` |
| `POST /negotiation/settings` | `inzerty_negotiation_settings_set` |
| `GET /negotiation/stats` | `inzerty_negotiation_stats` |
| `POST /negotiation/calculate` | `inzerty_negotiation_calculate` |
| `POST /negotiation/counter` | `inzerty_negotiation_counter` |
| `POST /negotiation/save` | `inzerty_negotiation_save` |
| `GET /negotiation/history/:matchKey` | `inzerty_negotiation_history` |
| `GET /negotiation/logs` | `inzerty_negotiation_logs` |
| `POST /negotiation/analyze-message` | `inzerty_negotiation_analyze_message` |
| `POST /negotiation/auto-counter` | `inzerty_negotiation_auto_counter` |
| `POST /ollama/toggle` | `inzerty_ollama_toggle` |
| `GET /ollama/status` | `inzerty_ollama_status` |
| `GET /pricing/market-price` | `inzerty_market_price` |
| `GET /pricing/profit-calculate` | `inzerty_profit_calculate` |
| `GET /priority/weights` | `inzerty_priority_weights_get` |
| `POST /priority/weights` | `inzerty_priority_weights_set` |
| `GET /priority/user-capacity` | `inzerty_user_capacity_get` |
| `POST /priority/user-capacity` | `inzerty_user_capacity_set` |
| `GET /priority/auto-prioritization` | `inzerty_auto_prioritization_get` |
| `POST /priority/auto-prioritization` | `inzerty_auto_prioritization_set` |
| `GET /priority/market-trends` | `inzerty_market_trends` |
| `GET /priority/historical-accuracy` | `inzerty_historical_accuracy` |
| `GET /priority/dashboard` | `inzerty_priority_dashboard` |
| `GET /priority/:matchKey` | `inzerty_priority_get` |
| `POST /priority/calculate` | `inzerty_priority_calculate` |
| `POST /priority/recalculate-all` | `inzerty_priority_recalculate_start` |
| `GET /reports/daily` | `inzerty_report_daily` |
| `POST /scrape-all/` | `inzerty_scrape_start` |
| `POST /scrape-all/multi` | `inzerty_scrape_start` |
| `POST /scrape-all-multi` | `inzerty_scrape_start` |
| `GET /settings/` | `inzerty_settings_get` |
| `POST /settings/` | `inzerty_settings_set` |
| `GET /templates/messages` | `inzerty_templates_list` |
| `POST /templates/messages` | `inzerty_templates_set` |

## Nástroje bez REST cesty

Čtyři MCP nástroje záměrně nemají REST protějšek (vědomá výjimka hlídaná
testem `mcp-acceptance.test.ts`): `inzerty_backup_list`,
`inzerty_backup_create`, `inzerty_templates_get`, `inzerty_system_update`.
Celkem katalog 117 nástrojů (R65/W42/X6/D4), write scope 113.

## Automatizace (zapnutá)

Automatizace Muse běží od 2026-12-22 podle limitů potvrzených Cowleym
(i o víkendu): ranní digest kolem 7:30 (inkrementální scrape Bazoš CZ max
1× denně, výchozí limit 100 inzerátů na značku+typ, porovnání, TOP shody do
chatu, alert při zisku ≥ 1 500 Kč a skóre ≥ 70) a follow-up sweep kolem
8:00 jen jako návrh bez změn. Notebook musí ráno běžet; při nedostupnosti
nebo selhání jobu se reportuje chyba a běh se automaticky neopakuje. Další
scraping nad tento rámec jen s výslovným souhlasem Cowleyho.
