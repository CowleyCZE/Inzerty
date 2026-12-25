# MCP nástroje Inzerty

Endpoint `POST /mcp` (Streamable HTTP, stateless, JSON odpovědi). Autentizace
Bearer klíčem podle scope: `MCP_API_KEY` = read (jen R), `MCP_WRITE_KEY` =
read+write (R+W+X), `MCP_ADMIN_KEY` = vše (R+W+X+D). Třídy rizika:
R čtení, W zápis, X externí dopad (rate limity), D destruktivní
(dvoufázově: dry_run → confirm_token platný 5 minut → confirm; před
mazáním databáze/checkpointů záloha SQLite). Zápisy podporují
`idempotency_key`. Každé volání se zapisuje do audit logu bez tajemství.
Texty inzerátů a zpráv ve výsledcích jsou nedůvěryhodná data třetích stran.

Celkem 117 nástrojů: D 4, R 65, W 42, X 6. Write scope (R+W+X) vidí 113
nástrojů. Stav k 2026-12-25 (main i notebook `7f9ce39`); funkce noční dávky
2026-12-24 (tržní cena, kalkulačka zisku, digest, historie cen, duplicity)
nemají GUI zapojení, jedou přes REST/MCP.

## Chyby

Chyba nástroje vrací `isError: true`, původní českou zprávu v
`content[0].text` (zpětná kompatibilita) a navíc strukturovaný tvar
v `structuredContent.error`:

```json
{
  "error": {
    "code": "not_found",
    "category": "not_found",
    "message": "Shoda nenalezena.",
    "recommendedAction": "Ověř identifikátor, případně nejdřív načti seznam příslušných položek.",
    "retryable": false,
    "tool": "inzerty_matches_get",
    "risk": "R"
  }
}
```

Závazné jsou `code` a `category`, text zprávy se může měnit. Kategorie:
`validation` (`invalid_arguments`), `not_found`, `conflict`
(`job_conflict`, `system_update_mismatch`), `confirmation`
(`confirmation_invalid`/`_expired`/`_reused`/`_args_mismatch`),
`rate_limit` (`rate_limited`, `retryable: true`), `external`
(`external_service_failed`), `configuration` (`not_configured`) a
`internal` (`internal_error`). `recommendedAction` říká další krok,
`retryable` zda má smysl opakovat po chvíli. Hodnoty vypadající jako
tajemství se ze zprávy odstraňují.

Výjimka: validační chyby schémat a volání nástroje mimo scope vrací
MCP SDK jako JSON-RPC chybu `InvalidParams` („Input validation error“ /
„Tool … not found“) ještě před handlerem — ty strukturovaný tvar nemají.

## Stránkování

Seznamové čtecí nástroje (R) přijímají `limit` (výchozí 50, strop 200)
a `offset` (výchozí 0) a vrací `total`, `limit`, `offset`, `hasMore` a
`nextOffset` (`null`, když další stránka není). Platí pro seznamy
inzerátů, shod, jobů, záloh, checkpointů, metadat, obchodů, follow-upů
(včetně košů souhrnu), fraud flagů a historie, watchlistu, prioritního
dashboardu, analytiky za období, historie a logů vyjednávání, šablon,
konverzací, schůzek, kalendáře, e-mailových šablon a logů. Historie cen
inzerátu stránkuje stejně (`total/limit/offset/hasMore/nextOffset`).

Vědomé výjimky: `inzerty_notifications_list` stránkuje kurzorem
(`after` + `limit`, vrací `cursor` a `hasMore`), `inzerty_digest_summary`
je top-N souhrn (jen `limit`, strop 50) a pevně ohraničené souhrny
(`inzerty_market_trends`, `inzerty_fraud_report`,
`inzerty_meeting_suggest`) stránkování nemají. Ostatní R nástroje
vrací jeden záznam, agregát nebo výpočet.

| Nástroj | Riziko | Popis |
|---|---|---|
| `inzerty_ads_duplicates` | R | Skupiny pravděpodobně duplicitních inzerátů: stejný normalizovaný titulek (bez diakritiky/interpunkce) a stejná cena v Kč, ale různé URL. Volitelně jen nabídky/poptávky (adType), stránkované; každá skupina má počet, počet různých URL a ukázku inzerátů. |
| `inzerty_ads_get` | R | Detail inzerátu podle id nebo URL (bez embeddingu a údajů o prodejci). |
| `inzerty_ads_list` | R | Inzeráty z databáze s filtry (značka, typ nabídka/poptávka, zdroj, lokalita, cena, fulltext) a stránkováním. |
| `inzerty_ads_price_history` | R | Historie cen jednoho inzerátu podle id nebo URL (právě jeden parametr): záznam při prvním uložení a při každé změně ceny, od nejnovějšího, s předchozí cenou. Ceny v Kč (priceValue). |
| `inzerty_alerts_config_get` | R | Konfigurace alertů s maskovanými tajemstvími (token/webhooky jen jako •••• + has* příznaky). |
| `inzerty_analytics_overview` | R | Analytika obchodů: celkem/uzavřené, průměrný zisk, doba do uzavření, revenue, úspěšnost. |
| `inzerty_analytics_period` | R | Uzavřené obchody za posledních N dní (1–3650), stránkované. |
| `inzerty_auto_prioritization_get` | R | Nastavení automatické prioritizace (zapnutí, prahy, řazení). |
| `inzerty_backup_list` | R | Seznam záloh SQLite databáze v backend/backups (název, velikost, čas). |
| `inzerty_calendar_event_get` | R | Kalendářní událost pro matchKey (null, pokud žádná není). |
| `inzerty_calendar_export_ical` | R | iCal text události pro matchKey (pro import do kalendáře). |
| `inzerty_calendar_list` | R | Kalendářní události v rozsahu from/to a podle stavu, stránkované. |
| `inzerty_checkpoints_list` | R | Checkpointy inkrementálního scrapingu (značka+typ → poslední známý inzerát). |
| `inzerty_conversations_get` | R | Historie konverzace pro matchKey, stránkovaná. |
| `inzerty_conversations_list` | R | Poslední zprávy konverzací napříč obchody (bez kontextových snapshotů). |
| `inzerty_deals_get_state` | R | Stav obchodu pro matchKey (bez vedlejších efektů; neexistující vrací chybu). |
| `inzerty_deals_overview` | R | Přehled obchodů: pipeline, všechny stavy (stránkované) a uvízlé obchody. Bez textů konverzací (ty má inzerty_conversations_list). |
| `inzerty_deals_pipeline` | R | Pipeline obchodů: počty v 8 stavech (jen aktivní shody: status != stale, resolved=0; terminální stavy zůstávají) + deska obchodů (stránkovaná). |
| `inzerty_digest_summary` | R | Souhrnný digest jedním voláním: počty inzerátů (nabídky/poptávky, podle zdroje), aktivní shody, TOP shody podle čistého zisku s podobností a příznaky rizika, kandidáti na alert (čistý zisk ≥ 1500 Kč a overallScore ≥ 70), pipeline obchodů a follow-upy po splatnosti. Jen čtení, nic neodesílá. |
| `inzerty_email_settings_get` | R | SMTP nastavení s maskovaným heslem (null, pokud není uložené). |
| `inzerty_email_templates_list` | R | E-mailové šablony uložené v DB, stránkované. |
| `inzerty_export_sheets_config_get` | R | Konfigurace Google Sheets exportu s maskovaným API klíčem a webhook URL. |
| `inzerty_followups_list` | R | Follow-upy v okně from/to, podle stavu, nebo jen prošlé (overdue=true). |
| `inzerty_followups_summary` | R | Souhrn follow-upů: prošlé / dnes / zítra / tento týden (počty + položky do limitu). |
| `inzerty_fraud_flags_list` | R | Fraud flagy (volitelně jen nevyřešené), stránkované. Evidence může obsahovat úryvky zpráv. |
| `inzerty_fraud_history` | R | Historie fraud analýz, volitelně pro jeden matchKey. |
| `inzerty_fraud_report` | R | Souhrnný fraud report: počty podle rizika, watchlist, nejčastější typy podvodů. |
| `inzerty_fraud_thresholds_get` | R | Nastavené prahy fraud rizika (nebo výchozí, pokud nejsou uložené). |
| `inzerty_health` | R | Stav backendu: databáze, Ollama, verze Node, uptime a počty jobů podle stavu. Bez osobních dat. |
| `inzerty_historical_accuracy` | R | Historická přesnost predikcí zisku z uzavřených obchodů (null při méně než 5 obchodech). |
| `inzerty_jobs_get` | R | Detail jednoho jobu podle id včetně výsledku/chyby. |
| `inzerty_jobs_list` | R | Seznam asynchronních jobů (scrape/compare/automation/recalculate) od nejnovějšího, se stavem a progressem. |
| `inzerty_logs_list` | R | Poslední runtime logy backendu (v paměti, max 500), volitelně filtr podle typu info|success|error|system. |
| `inzerty_market_trends` | R | Tržní trendy top značek (z uložených trendů, jinak odvozené z inzerátů). |
| `inzerty_market_price` | R | Tržní cena z nabídek v DB pro značku a volitelně model z titulku: počet, min, q1/q3, medián, max (Kč), lowSample při <5 nabídkách; volitelná price → odchylka % od mediánu a klasifikace pod/průměr/nad (±10 %). Příslušenství a placeholder ceny se vyřazují, úložiště se nerozlišuje. REST: `GET /pricing/market-price?brand=&model=&price=`. |
| `inzerty_match_meta_get` | R | Metadata jedné shody podle matchKey. |
| `inzerty_match_meta_list` | R | Metadata karet shod (stav, priorita, poznámka, checklist, follow-up), stránkované. |
| `inzerty_matches_get` | R | Detail shody podle kanonického matchKey (offerUrl__demandUrl) včetně skóre, metadat, čerstvosti (staleRisk) a příznaku offerPriceDrop (cena nabídky klesla oproti historii). |
| `inzerty_matches_list` | R | Arbitrážní shody nabídka×poptávka z DB: filtry (značka, fulltext, min. zisk, stav, skrýt vyřešené), řazení a stránkování. Každá shoda má navíc offerAgeDays/demandAgeDays, offerLastSeenDaysAgo/demandLastSeenDaysAgo staleRisk (low/medium/high) a offerPriceDrop (pokles ceny nabídky podle historie cen). |
| `inzerty_matches_stats` | R | Statistika shod: nové/kontaktované/uzavřené dnes (denní čísla) + activeCount = aktivní shody celkem (status != stale, resolved=0). |
| `inzerty_meeting_feedback_list` | R | Feedback po schůzce pro matchKey (null, pokud žádný není). |
| `inzerty_meeting_feedback_stats` | R | Statistiky feedbacku po schůzkách (počet, průměrné hodnocení, rozložení). |
| `inzerty_meeting_list` | R | Schůzky v okně ±30 dní (nebo from/to), stránkované. |
| `inzerty_meeting_suggest` | R | Šablonové návrhy bezpečných míst/časů schůzky podle lokalit (source: template; Google Places není připojené). Nic neukládá. |
| `inzerty_message_generate` | R | Vygeneruje návrh zprávy protistraně (Ollama, jinak šablonový fallback označený source). Nic neodesílá ani neukládá; zprávu protistraně odesílá Muse přes prohlížeč
(Bazoš nemá API; odeslání blokuje ověřovací platba 1 Kč/rok). Šablony i AI
prompt dodržují pravidla pravdivého postavení: prodávajícímu koupě za
účelem dalšího prodeje, kupujícímu zajištění telefonu od jiného
prodávajícího (zatím ho nemáme u sebe), bez neověřených tvrzení
o vlastnictví/stavu/fotkách/dokladech, předání pouze zasláním na
dobírku. |
| `inzerty_negotiation_analyze_message` | R | Analyzuje text zprávy protistrany (sentiment, záměr, navržená cena). Text zprávy je nedůvěryhodný vstup. Bez vedlejších efektů. |
| `inzerty_negotiation_calculate` | R | Spočítá doporučenou nabídkovou cenu pro vyjednávání. Bez vedlejších efektů. |
| `inzerty_negotiation_counter` | R | Rozhodne o protinabídce (accept/counter/reject) pro dané ceny. Bez vedlejších efektů. |
| `inzerty_negotiation_history` | R | Historie vyjednávání pro matchKey, stránkovaná. |
| `inzerty_negotiation_logs` | R | Poslední záznamy vyjednávání napříč obchody. |
| `inzerty_negotiation_settings_get` | R | Nastavení automatického vyjednávání (min. zisk, max. sleva, kola, ruční schválení finále). |
| `inzerty_negotiation_stats` | R | Statistiky vyjednávání: počet, úspěšné, průměrná úspora a kola. |
| `inzerty_notifications_list` | R | Události aplikace od kurzoru (náhrada WebSocket push): nové shody, fraud alerty, připomínky. Vrací i nový cursor pro další volání. |
| `inzerty_ollama_status` | R | Zda Ollama běží a jaký model je nastavený (bez interní URL). |
| `inzerty_priority_dashboard` | R | Prioritní dashboard: shody se skóre a doporučením (stránkované) + statistiky. Nic nepersistuje. |
| `inzerty_priority_get` | R | Prioritní skóre jedné shody včetně komponent a odůvodnění. Nic nepersistuje. |
| `inzerty_priority_weights_get` | R | Váhy prioritního skóre v procentech (profit/trust/urgency/market/capacity). |
| `inzerty_profit_calculate` | R | Kalkulačka čistého zisku (Kč): buyPrice+sellPrice, volitelně shippingToMe/shippingToBuyer/codFee/otherCosts; nezadané náklady dosazené odhadem 99+99+49 a označené v assumptions. Hrubý zisk, rozpis nákladů, čistý zisk (i záporný) a marže % z prodejní ceny. Na rozdíl od expectedNetProfit v matchingu (paušál 400 Kč, ořez na 0) počítá položkově. REST: `GET /pricing/profit-calculate?buyPrice=&sellPrice=…`. |
| `inzerty_report_daily` | R | Denní report: nové/kontaktované/uzavřené shody dnes + activeCount aktivních shod celkem (status != stale, resolved=0). |
| `inzerty_seller_reputation_get` | R | Reputace prodejce podle identifikátoru (uložená, nebo odvozená z fraud flagů). Identifikátor může být osobní údaj. |
| `inzerty_settings_get` | R | Nastavení aplikace z DB (bez tajemství — klíče s token/secret/password/webhook/proxy se odstraňují) a aktuální Ollama model. Bez vedlejších efektů. |
| `inzerty_templates_get` | R | Výchozí šablona zprávy pro kanál (bazos|sms|email) a stranu (seller|buyer). |
| `inzerty_templates_list` | R | Šablony zpráv (kanál×strana) uložené v DB. |
| `inzerty_user_capacity_get` | R | Kapacita uživatele: max. aktivních obchodů, aktuální vytížení, preferované značky. |
| `inzerty_watchlist_list` | R | Watchlist podezřelých prodejců (výchozí jen aktivní), stránkovaný. Identifikátory mohou být osobní údaje. |
| `inzerty_alerts_config_set` | W | Nastaví konfiguraci alertů (Telegram/Discord/e-mail webhook, prahy). Maskované hodnoty tajemství se nepřepíší. Výsledek vrací tajemství jen maskovaná. |
| `inzerty_auto_prioritization_set` | W | Nastaví automatickou prioritizaci (zapnutí, prahy, řazení). |
| `inzerty_automation_run_all` | W | Spustí automatizační pipeline pro jednu shodu (priorita, fraud, vyjednávání, schůzka, notifikace do GUI) jako job. S dry_run=true jen spočítá kroky bez zápisů a vrátí výsledek rovnou. |
| `inzerty_backup_create` | W | Vytvoří zálohu SQLite databáze do složky backups na notebooku. |
| `inzerty_calendar_create` | W | Vytvoří kalendářní událost pro shodu. |
| `inzerty_calendar_status_set` | W | Nastaví stav kalendářní události (scheduled/confirmed/completed/cancelled). |
| `inzerty_compare_start` | W | Spustí porovnávání nabídek a poptávek (hledání shod) jako job na pozadí. Vrací jobId. |
| `inzerty_conversations_add` | W | Přidá zprávu do historie konverzace shody (jen záznam, nic neodesílá). |
| `inzerty_deals_set_state` | W | Nastaví stav obchodu pro shodu (new/contacted/negotiating/agreed/meeting_scheduled/completed/cancelled/stalled). Při contacted automaticky vytvoří follow-up +2 dny, pokud žádný otevřený neexistuje; výsledek říká followUpCreated. |
| `inzerty_email_settings_set` | W | Nastaví SMTP konfiguraci e-mailů. Maskované heslo se nepřepíše; výsledek vrací heslo jen maskované. |
| `inzerty_email_templates_set` | W | Uloží e-mailovou šablonu (jméno, předmět, tělo). |
| `inzerty_export_csv` | W | Vyexportuje shody jako CSV text (s ochranou proti formula injection). Nic neodesílá ven. |
| `inzerty_export_json` | W | Vyexportuje shody jako JSON řádky. Nic neodesílá ven. |
| `inzerty_export_sheets_config_set` | W | Nastaví export do Google Sheets (Apps Script webhook). Maskované hodnoty se nepřepíší; výsledek vrací tajemství jen maskovaná. |
| `inzerty_followups_claim` | W | (generovaný nástroj) |
| `inzerty_followups_complete` | W | (generovaný nástroj) |
| `inzerty_followups_remind` | W | (generovaný nástroj) |
| `inzerty_followups_snooze` | W | (generovaný nástroj) |
| `inzerty_fraud_analyze` | W | Provede analýzu rizika podvodu pro shodu a uloží ji (při vysokém riziku i flag/watchlist). Bez match payloadu použije data z DB. |
| `inzerty_fraud_resolve` | W | Označí fraud flag jako vyřešený. |
| `inzerty_fraud_thresholds_set` | W | Nastaví prahy fraud analýzy (0–100). |
| `inzerty_jobs_cancel` | W | Požádá o kooperativní zrušení běžícího jobu (zastaví se mezi kroky). |
| `inzerty_match_meta_update` | W | Aktualizuje metadata shody (status, priorita, poznámka, follow-up, checklist). |
| `inzerty_matches_bulk_update` | W | Hromadně nastaví shodám resolved/status/priority v metadatech. |
| `inzerty_matches_mark_seen` | W | Označí shody jako viděné (nebudou se hlásit jako nové). |
| `inzerty_meeting_cancel` | W | (generovaný nástroj) |
| `inzerty_meeting_complete` | W | (generovaný nástroj) |
| `inzerty_meeting_feedback_add` | W | Uloží zpětnou vazbu ze schůzky a podle hodnocení nastaví stav obchodu (případně naplánuje follow-up). |
| `inzerty_meeting_remind` | W | Odešle připomínku schůzky do GUI (WebSocket) a potvrdí událost. |
| `inzerty_meeting_schedule` | W | Naplánuje schůzku pro shodu (kalendářní událost + stav obchodu meeting_scheduled). |
| `inzerty_negotiation_auto_counter` | W | Automaticky rozhodne o protinabídce s kontextem historie shody a rozhodnutí uloží do historie vyjednávání. |
| `inzerty_negotiation_save` | W | Uloží záznam vyjednávání pro shodu. |
| `inzerty_negotiation_settings_set` | W | Nastaví pravidla vyjednávání (min. zisk, max. sleva, prahy automatiky). |
| `inzerty_ollama_toggle` | W | Spustí nebo zastaví lokální Ollama server. |
| `inzerty_priority_calculate` | W | Spočítá a uloží prioritní skóre jedné shody. |
| `inzerty_priority_recalculate_start` | W | Spustí přepočet priorit všech shod jako job na pozadí. Vrací jobId. |
| `inzerty_priority_weights_set` | W | Nastaví váhy prioritního skóre v procentech (profitability/trustworthiness/urgency/marketTrend/capacity). |
| `inzerty_settings_set` | W | Uloží nastavení aplikace (model Ollamy a/nebo config; tajemství se z configu odstraňují). |
| `inzerty_templates_set` | W | Uloží šablonu zprávy pro kanál a stranu (bazos/sms/email × seller/buyer). |
| `inzerty_user_capacity_set` | W | Nastaví kapacitu uživatele (max. aktivních obchodů, preferované značky). |
| `inzerty_watchlist_add` | W | Přidá prodejce na watchlist rizikových prodejců. |
| `inzerty_watchlist_remove` | W | Odebere prodejce z watchlistu (deaktivuje záznam). |
| `inzerty_alerts_notify` | X | Pošle alert o TOP shodách nad prahy zisku/skóre na nastavené kanály. EXTERNÍ DOPAD: skutečné odeslání zpráv. Rate limit 20/h. |
| `inzerty_alerts_test` | X | Odešle testovací alert na všechny nastavené kanály (Telegram/Discord/e-mail webhook). EXTERNÍ DOPAD: skutečné odeslání zpráv. Rate limit 10/h. |
| `inzerty_email_send` | X | Odešle e-mail přes nastavené SMTP. EXTERNÍ DOPAD: skutečný e-mail příjemci. Rate limit 10/h. Před odesláním vždy ověř příjemce a text s uživatelem. |
| `inzerty_export_sheets` | X | Vyexportuje shody do Google Sheets přes nastavený Apps Script webhook. EXTERNÍ DOPAD: zápis do tabulky uživatele. Bez webhooku poctivě selže (přímé Sheets API vyžaduje OAuth). Rate limit 10/h. |
| `inzerty_scrape_start` | X | Spustí scrapování inzerátů z Bazoše (a případně dalších platforem) jako job na pozadí. EXTERNÍ DOPAD: HTTP požadavky na Bazoš. Vrací jobId; stav přes inzerty_jobs_get. Stejný typ jobu nesmí běžet dvakrát. Výchozí limit 100 inzerátů na
značku+typ; checkpoint nezahazuje nové inzeráty z téhož dne a checkpoint
URL scrape neukončuje (známé inzeráty se přeskakují, konec po sérii 20). |
| `inzerty_system_update` | X | Aktualizuje backend na notebooku: git pull --ff-only main, npm install v backendu jen při změně závislostí, restart služby inzerty-backend. Dvoufázově přes confirm_token; confirm musí nést expectedCommit z dry_run a hash se ověří před stažením i po něm, při neshodě se nerestartuje. Při lokálních změnách se odmítne. Jen na výslovný pokyn uživatele. |
| `inzerty_calendar_delete` | D | DESTRUKTIVNÍ: smaže kalendářní událost shody. Dvoufázově přes confirm_token. |
| `inzerty_checkpoints_reset` | D | DESTRUKTIVNÍ: resetuje checkpointy scrapování (všechny, nebo jeden brand+adType) — příští scrape projde inzeráty znovu. Předem záloha. Dvoufázově přes confirm_token. |
| `inzerty_database_clear` | D | DESTRUKTIVNÍ: vymaže celou databázi (inzeráty, shody, metadata, nastavení). Předem vytvoří zálohu SQLite. Dvoufázově: bez confirm_token jen dry_run s popisem dopadu. |
| `inzerty_logs_clear` | D | DESTRUKTIVNÍ: vymaže runtime logy. Dvoufázově přes confirm_token. |

## Poznámky

- Čisté výpočty bez vedlejších efektů (`inzerty_market_price`,
  `inzerty_profit_calculate`, `inzerty_negotiation_calculate`,
  `inzerty_negotiation_counter`, `inzerty_negotiation_analyze_message`,
  `inzerty_message_generate`) jsou třída R, i když byly v katalogu plánu
  u zápisových nástrojů — nic neukládají ani neodesílají.
- Dlouhé operace (scrape, compare, automatizace, přepočet priorit) běží
  jako joby; stav přes `inzerty_jobs_get`, zrušení `inzerty_jobs_cancel`.
- Přímý export do Google Sheets API není dostupný bez OAuth účtu;
  `inzerty_export_sheets` používá Apps Script webhook a bez něj poctivě selže.
- Neimplementované záměrně v MCP: odesílání zpráv na Bazoš (žádné API —
  provozně je posílá Muse přes prohlížeč), OAuth pro Sheets,
  resources/prompts (klient Muse je neumí).
- Provozně TOP shody chodí jen do chatu v ranním digestu; alert nástroje
  (Telegram/Discord/webhook) nejsou nastavené.
