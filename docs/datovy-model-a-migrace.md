# Datový model a migrace SQLite (INZ-04)

Zdroj pravdy je kód: `backend/src/database/schema.ts` (SQLITE_SCHEMA +
SQLITE_COLUMN_MIGRATIONS), `backend/src/database/init.ts` (EXTRA_TABLES,
initDb, clearDatabase), `backend/src/database/connection.ts` (cesta,
PRAGMA). Tento dokument je mapa, ne náhrada schématu; při rozporu platí kód.
Ověřeno 27. 12. 2026. Databáze je jen SQLite (PostgreSQL režim odstraněn
auditem 25. 12. 2026), soubor `backend/inzerty.db`, přepsatelný `SQLITE_PATH`.

## Tabulky podle domén (37)
- **Inzeráty a shody:** `ads` (PK id: hlavní cesta scrapingu ukládá
  URL inzerátu, multi-platform cesta numerické external_id; identita
  při ukládání se proto dohledává i podle URL, viz `saveAd` v
  `database/repositories/ads.repository.ts`; title, price text +
  price_value v Kč, location, description, date_posted/posted_at, url,
  image_url, ad_type nabidka/poptavka, brand, scraped_at, model_ai +
  embedding/embedding_dim pro Ollama, source, external_id, seller_info a
  metadata jako JSON text; UNIQUE(url, ad_type)), `ad_price_history`
  (ad_id → ads, cena a previous_price_value při změně), `matches`
  (offer_id/demand_id → ads, similarity_score, UNIQUE dvojice),
  `scrape_checkpoints` (PK brand+ad_type, last_seen_url/date).
- **Obchody:** `match_meta` (PK match_key, status/note/priority,
  follow_up, checklist_json), `conversations` (match_key → match_meta,
  message/sender/channel), `deal_states` (match_key UNIQUE, state),
  `followup_schedule`, `calendar_events`, `meeting_feedback`,
  `deal_analytics` (match_key UNIQUE, zisk/doba obchodu).
- **Podvody a vyjednávání:** `fraud_flags`, `fraud_analysis_history`,
  `seller_watchlist`, `seller_reputation`, `fraud_thresholds` (1 řádek),
  `negotiation_history`, `negotiation_patterns`, `negotiation_settings`.
- **Nastavení a šablony (clearDatabase je nemaže):** `email_settings`
  (SMTP, heslo v DB – v API/MCP jen maskované), `email_templates`,
  `message_templates`, `priority_weights`, `priority_settings`,
  `user_capacity`, `alert_settings` (tokeny/webhooky, maskované),
  `export_settings` (API klíč/webhook, maskované), `app_config`
  (key/value JSON konfigurace frontendu).
- **Provoz a ML:** `jobs`, `events`, `audit_log`, `runtime_logs`,
  `mcp_idempotency`, `mcp_confirmations` (jen hash tokenu), `ml_models`,
  `market_trends`, `email_notifications_log`.
Cizí klíče mají jen některé tabulky: `ad_price_history` a `matches`
→ `ads`; `conversations`, `deal_states`, `followup_schedule`,
`negotiation_history`, `calendar_events` a `meeting_feedback`
→ `match_meta`. Ostatní vazby přes `match_key` (`deal_analytics`,
`fraud_analysis_history`) FK nemají záměrně: match_key přežije
přepočet shod. Cizí klíče jsou zapnuté (`PRAGMA foreign_keys = ON`),
režim WAL, busy_timeout 5 000 ms. Výchozí řádky nastavení se zakládají
přes `INSERT OR IGNORE` přímo v SQLITE_SCHEMA (`priority_weights`,
`priority_settings`, `fraud_thresholds`, `alert_settings`,
`export_settings`, `negotiation_settings`, vždy id 1).

`clearDatabase()` maže jen 17 datových tabulek: `matches`, `match_meta`,
`scrape_checkpoints`, `conversations`, `deal_states`,
`followup_schedule`, `fraud_flags`, `seller_watchlist`,
`negotiation_history`, `deal_analytics`, `fraud_analysis_history`,
`calendar_events`, `meeting_feedback`, `jobs`, `events`,
`ad_price_history`, `ads` (v transakci, pak VACUUM). Nastavení, šablony,
`seller_reputation`, `negotiation_patterns`, `market_trends`,
`ml_models`, logy a MCP tabulky zůstávají.

## Jak migrace fungují dnes
1. `initDb()` při startu vykoná SQLITE_SCHEMA (vše `CREATE TABLE/INDEX
   IF NOT EXISTS`) a EXTRA_TABLES; chyby „already exists“ ignoruje.
2. Sloupcové migrace: pro tabulku `ads` porovná `PRAGMA table_info(ads)`
   se SQLITE_COLUMN_MIGRATIONS (`model_ai`, `embedding`,
   `embedding_dim`, `price_value`, `location`, `description`,
   `date_posted`, `image_url`, `ad_type`, `brand`, `scraped_at`,
   `source`, `external_id`, `posted_at`, `seller_info`, `metadata`)
   a chybějící sloupce přidá `ALTER TABLE ADD COLUMN`. Jen aditivní
   změny; žádný `user_version`, žádné down-migrace, přejmenování/mazání
   sloupců se nedělá. **Omezení:** sloupcové migrace existují jen pro
   `ads` – nový sloupec jiné tabulky stará DB nedostane, protože
   `CREATE TABLE IF NOT EXISTS` existující tabulku nemění. Taková změna
   vyžaduje vlastní migraci v `init.ts` a test na staré DB.
   Chyby jednotlivých příkazů SQLITE_SCHEMA se jen zalogují a init
   pokračuje; chyby EXTRA_TABLES (včetně unikátního indexu
   `idx_calendar_events_unique`) init naopak shodí.
3. Nová tabulka = přidat do SQLITE_SCHEMA (nebo EXTRA_TABLES) s
   IF NOT EXISTS; nový sloupec do `ads` = přidat do schématu i do
   SQLITE_COLUMN_MIGRATIONS, jinak ho stará DB nedostane.

## Bezpečná změna schématu (postup a návrat)
1. Záloha souboru DB před změnou (kopie po `wal_checkpoint(TRUNCATE)`,
   viz backupSqliteDb v connection.ts; MCP destruktivní nástroje zálohu
   dělají automaticky).
2. Jen aditivní DDL podle bodu 3 výše + test na prázdné i „staré“ DB
   (SQLITE_PATH na dočasný soubor, vzor v backend testech).
3. Návrat zpět = zastavit backend, vrátit zálohu DB a předchozí verzi
   kódu. Protože migrace jsou aditivní, starší kód nad novější DB
   obvykle běží; opačně (nový kód, stará DB) migrace doplní initDb.
4. Změna schématu vyžaduje rozhodnutí vlastníka (viz AGENTS.md).

## AGENTS.md a hlídání tohoto dokumentu
`AGENTS.md` v kořeni existuje, je jediným zdrojem pravdy pro agenty
(ostatní pokynové soubory na něj odkazují) a na tento dokument odkazuje;
příkazy v něm odpovídají `package.json` v kořeni i v `backend/`
(ověřeno 27. 12. 2026). Shodu tohoto dokumentu se schématem hlídá
`backend/src/database/schema-doc.test.ts` v běžné testovací sadě:
každá tabulka ze `schema.ts`/`init.ts`, každá sloupcová migrace a každá
tabulka mazaná v `clearDatabase()` tu musí být uvedená a počet tabulek
musí sedět.
