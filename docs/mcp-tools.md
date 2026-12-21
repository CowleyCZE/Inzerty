# MCP nástroje Inzerty

MCP server běží v backendu na `POST /mcp` (Streamable HTTP, stateless, JSON odpovědi,
SDK `@modelcontextprotocol/sdk` v1). Autentizace Bearer klíčem z `backend/.env`:
`MCP_API_KEY` = scope read, `MCP_WRITE_KEY` = read+write, `MCP_ADMIN_KEY` = vše.
Bez klíčů: v produkci 503, mimo produkci jen čtení. Host musí být loopback nebo
v `MCP_ALLOWED_HOSTS`; cizí Origin se odmítá. Každé volání se auditloguje bez tajemství.
Tajemství se vrací jen maskovaná. Texty inzerátů a zpráv jsou nedůvěryhodná data.

Třídy rizika: **R** čtení, **W** zápis, **X** externí dopad, **D** destruktivní (dvoufázově).

## Implementované nástroje

| Nástroj | Třída | Popis |
|---|---|---|
| `inzerty_health` | R | Stav backendu: databáze, Ollama, verze Node, uptime a počty jobů podle stavu. Bez osobních dat. |
| `inzerty_logs_list` | R | Poslední runtime logy backendu (v paměti, max 500), volitelně filtr podle typu info|success|error|system. |
| `inzerty_notifications_list` | R | Události aplikace od kurzoru (náhrada WebSocket push): nové shody, fraud alerty, připomínky. Vrací i nový cursor pro další volání. |
| `inzerty_jobs_list` | R | Seznam asynchronních jobů (scrape/compare/automation/recalculate) od nejnovějšího, se stavem a progressem. |
| `inzerty_jobs_get` | R | Detail jednoho jobu podle id včetně výsledku/chyby. |
| `inzerty_backup_list` | R | Seznam záloh SQLite databáze v backend/backups (název, velikost, čas). |
| `inzerty_ads_list` | R | Inzeráty z databáze s filtry (značka, typ nabídka/poptávka, zdroj, lokalita, cena, fulltext) a stránkováním. |
| `inzerty_ads_get` | R | Detail inzerátu podle id nebo URL (bez embeddingu a údajů o prodejci). |
| `inzerty_matches_list` | R | Arbitrážní shody nabídka×poptávka z DB: filtry (značka, fulltext, min. zisk, stav, skrýt vyřešené), řazení a stránkování. |
| `inzerty_matches_get` | R | Detail shody podle kanonického matchKey (offerUrl__demandUrl) včetně skóre a metadat. |
| `inzerty_matches_stats` | R | Denní statistika metadat shod: nové/kontaktované/uzavřené dnes. |
| `inzerty_checkpoints_list` | R | Checkpointy inkrementálního scrapingu (značka+typ → poslední známý inzerát). |
| `inzerty_match_meta_list` | R | Metadata karet shod (stav, priorita, poznámka, checklist, follow-up), stránkované. |
| `inzerty_match_meta_get` | R | Metadata jedné shody podle matchKey. |
| `inzerty_deals_pipeline` | R | Pipeline obchodů: počty v 8 stavech + deska obchodů (stránkovaná). |
| `inzerty_deals_overview` | R | Přehled obchodů: pipeline, všechny stavy (stránkované) a uvízlé obchody. Bez textů konverzací (ty má inzerty_conversations_list). |
| `inzerty_deals_get_state` | R | Stav obchodu pro matchKey (bez vedlejších efektů; neexistující vrací chybu). |
| `inzerty_followups_list` | R | Follow-upy v okně from/to, podle stavu, nebo jen prošlé (overdue=true). |
| `inzerty_followups_summary` | R | Souhrn follow-upů: prošlé / dnes / zítra / tento týden (počty + položky do limitu). |
| `inzerty_fraud_flags_list` | R | Fraud flagy (volitelně jen nevyřešené), stránkované. Evidence může obsahovat úryvky zpráv. |
| `inzerty_fraud_report` | R | Souhrnný fraud report: počty podle rizika, watchlist, nejčastější typy podvodů. |
| `inzerty_fraud_history` | R | Historie fraud analýz, volitelně pro jeden matchKey. |
| `inzerty_fraud_thresholds_get` | R | Nastavené prahy fraud rizika (nebo výchozí, pokud nejsou uložené). |
| `inzerty_seller_reputation_get` | R | Reputace prodejce podle identifikátoru (uložená, nebo odvozená z fraud flagů). Identifikátor může být osobní údaj. |
| `inzerty_watchlist_list` | R | Watchlist podezřelých prodejců (výchozí jen aktivní), stránkovaný. Identifikátory mohou být osobní údaje. |
| `inzerty_priority_dashboard` | R | Prioritní dashboard: shody se skóre a doporučením (stránkované) + statistiky. Nic nepersistuje. |
| `inzerty_priority_get` | R | Prioritní skóre jedné shody včetně komponent a odůvodnění. Nic nepersistuje. |
| `inzerty_priority_weights_get` | R | Váhy prioritního skóre v procentech (profit/trust/urgency/market/capacity). |
| `inzerty_user_capacity_get` | R | Kapacita uživatele: max. aktivních obchodů, aktuální vytížení, preferované značky. |
| `inzerty_auto_prioritization_get` | R | Nastavení automatické prioritizace (zapnutí, prahy, řazení). |
| `inzerty_market_trends` | R | Tržní trendy top značek (z uložených trendů, jinak odvozené z inzerátů). |
| `inzerty_historical_accuracy` | R | Historická přesnost predikcí zisku z uzavřených obchodů (null při méně než 5 obchodech). |
| `inzerty_analytics_overview` | R | Analytika obchodů: celkem/uzavřené, průměrný zisk, doba do uzavření, revenue, úspěšnost. |
| `inzerty_analytics_period` | R | Uzavřené obchody za posledních N dní (1–3650), stránkované. |
| `inzerty_negotiation_settings_get` | R | Nastavení automatického vyjednávání (min. zisk, max. sleva, kola, ruční schválení finále). |
| `inzerty_negotiation_stats` | R | Statistiky vyjednávání: počet, úspěšné, průměrná úspora a kola. |
| `inzerty_negotiation_history` | R | Historie vyjednávání pro matchKey, stránkovaná. |
| `inzerty_negotiation_logs` | R | Poslední záznamy vyjednávání napříč obchody. |
| `inzerty_templates_list` | R | Šablony zpráv (kanál×strana) uložené v DB. |
| `inzerty_templates_get` | R | Výchozí šablona zprávy pro kanál (bazos|sms|email) a stranu (seller|buyer). |
| `inzerty_conversations_list` | R | Poslední zprávy konverzací napříč obchody (bez kontextových snapshotů). |
| `inzerty_conversations_get` | R | Historie konverzace pro matchKey, stránkovaná. |
| `inzerty_meeting_suggest` | R | Šablonové návrhy bezpečných míst/časů schůzky podle lokalit (source: template; Google Places není připojené). Nic neukládá. |
| `inzerty_meeting_list` | R | Schůzky v okně ±30 dní (nebo from/to), stránkované. |
| `inzerty_meeting_feedback_list` | R | Feedback po schůzce pro matchKey (null, pokud žádný není). |
| `inzerty_meeting_feedback_stats` | R | Statistiky feedbacku po schůzkách (počet, průměrné hodnocení, rozložení). |
| `inzerty_calendar_event_get` | R | Kalendářní událost pro matchKey (null, pokud žádná není). |
| `inzerty_calendar_list` | R | Kalendářní události v rozsahu from/to a podle stavu, stránkované. |
| `inzerty_calendar_export_ical` | R | iCal text události pro matchKey (pro import do kalendáře). |
| `inzerty_settings_get` | R | Nastavení aplikace z DB (bez tajemství — klíče s token/secret/password/webhook/proxy se odstraňují) a aktuální Ollama model. Bez vedlejších efektů. |
| `inzerty_ollama_status` | R | Zda Ollama běží a jaký model je nastavený (bez interní URL). |
| `inzerty_alerts_config_get` | R | Konfigurace alertů s maskovanými tajemstvími (token/webhooky jen jako •••• + has* příznaky). |
| `inzerty_email_settings_get` | R | SMTP nastavení s maskovaným heslem (null, pokud není uložené). |
| `inzerty_email_templates_list` | R | E-mailové šablony uložené v DB, stránkované. |
| `inzerty_export_sheets_config_get` | R | Konfigurace Google Sheets exportu s maskovaným API klíčem a webhook URL. |
| `inzerty_report_daily` | R | Denní report: nové/kontaktované/uzavřené shody dnes. |

## Mapování na REST / služby

Nástroje volají tytéž služby a repozitáře jako REST API (ne HTTP na vlastní API):
katalog inzerátů/shod `services/catalog.service.ts`, joby/události/audit
`services/jobs.service.ts`, doménová čtení repozitáře v `database/repositories/`
a exportované read funkce controllerů (fraud report/reputace, priority dashboard,
návrhy schůzek, nastavení vyjednávání). REST ekvivalenty jsou popsány v akceptační
matici `docs/mcp-akceptace.md`.

## Zatím neimplementované (fáze 3)

W/X/D nástroje z katalogu plánu: scrape/compare start, mark_seen, bulk_update,
match_meta update, deals set_state, followups akce, fraud analyze/resolve/
thresholds_set/watchlist add/remove, priority calculate/recalculate a nastavení,
negotiation calculate/counter/auto_counter/analyze_message/save/settings_set,
message_generate, templates set, conversations add, meeting schedule/remind/
cancel/complete/feedback_add, calendar create/status/delete, settings_set,
ollama_toggle, alerts config_set/test/notify, email settings_set/templates_set/send,
export csv/json/sheets, automation run_all, database_clear, logs_clear,
backup_create, jobs cancel, checkpoints reset.
