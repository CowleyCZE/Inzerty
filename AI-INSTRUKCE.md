# AI-INSTRUKCE – Inzerty (Bazoš Arbitráž)

> **Historický dokument (označeno 2026-12-25).** Popisuje dřívější stav
> před MCP propojením s Muse a nemusí odpovídat aktuálnímu kódu ani
> provozu. Aktuální stav: `README.md`, `docs/mcp-tools.md`,
> `docs/muse-propojeni.md` a `docs/manualni-kroky.md`. Nepoužívat jako
> seznam aktuálních úkolů ani jako autoritu pro práci na projektu.


Soubor je soběstačný: AI k projektu nemá jiný kontext. Řiď se jím a souborem `opravy-todo.md` v kořenu projektu.

## 1. O projektu

- **Název:** Inzerty – Český Inzertní Scraper UI (Bazoš Arbitráž, "Autonomní Scraper & Automatizace Obchodů"). GitHub: https://github.com/CowleyCZE/Inzerty.git
- **Účel:** Webová aplikace scrapuje inzeráty mobilních telefonů z Bazoš.cz (a Bazoš.sk), ukládá je, páruje **nabídky** s **poptávkami**, počítá arbitrážní skóre (`demandPrice - offerPrice`) a řídí obchodní postup (Kanban, follow-upy, šablony zpráv, detekce podvodů, vyjednávání, plánování schůzek). AI přes lokální Ollama; bez ní keyword fallback.
- **Technologie:**
  - Frontend: React 19, TypeScript ~5.8, Vite 6, Vitest 4 + Testing Library (jsdom). Název balíčku `cesky-inzertni-scraper-ui`.
  - Backend: Node.js (vyvíjeno na v22), Express 5, TypeScript (spouští `tsx`, bez build kroku), Axios, Cheerio, `ws` (WebSocket), SQLite (`sqlite3` + `sqlite`, výchozí) nebo PostgreSQL (`pg`, volitelně pgvector), Vitest + supertest.
  - AI: Ollama (`OLLAMA_URL`, `OLLAMA_MODEL`, v `.env` `all-minilm:22m`, README uvádí `llama3.2:1b`); režim `MODE=auto|ai|keyword`.
- **Absolutní cesta ke kořeni:** `/home/cowley/Documents/Github/Inzerty/` (pozor: starší skripty a dokumenty uvádějí `/home/cowley/Dokumenty/projekty/Inzerty` – to je zastaralá cesta, viz bod 22 v `opravy-todo.md`). Kořen zjistíš: `git rev-parse --show-toplevel`.
- **Struktura složek:**
  - `/` – frontend: `App.tsx`, `index.tsx`, `index.html`, `types.ts` (sdílené typy včetně backendu), `constants.ts`/`constants.tsx`, `vite.config.ts`, `tsconfig.json`, `test-setup.ts`
  - `components/` – React komponenty (MatchCard, MatchList, Settings, AlertsPanel, Fraud*, Priority*, Negotiation*, Meeting*, `useWebSocket.ts` aj.), `hooks/` – hooky pro API, `services/` – `geminiService.ts`, `messageTemplates.ts`, `utils/`
  - `backend/` – `package.json` (vlastní závislosti), `vitest.config.ts`, `.env` (necommitovat!), shell skripty
  - `backend/src/` – `index.ts` (vstup, port 3001 + WS 3002), `app.ts` (Express), `database.ts` (agregační export), `websocket.ts`, `routes/`, `controllers/`, `services/` (`scraping`, `matching`, `ai`), `scrapers/` (`BaseScraper`, `BazosCZScraper`, `BazosSKScraper`, `ScraperFactory`), `database/` (`connection`, `init`, `schema`, `repositories/*`, `query-builders/`), `utils/` (`ollama-manager`, `logger`, `cache`)
  - `dokumentace/`, `refaktorovani/` – dokumenty a výstupy; `.github/skills/find-incomplete-functions/` – skenovací nástroj
- **Vstupní body:** backend `backend/src/index.ts` (`npm start` / `npm run dev`), frontend `index.tsx` přes Vite (`npm run dev`, port 5173), komplexní start `start-vse.sh`.
- **Známé riziko:** v `backend/src/routes/index.ts` jsou zaregistrovány jen routy ollama, settings, scrape-all, compare, matches, logs, database, match-meta, alerts, export, followups, templates. Frontend volá další (~35) endpointy (`/fraud/*`, `/priority/*`, `/negotiation/*`, `/deals/*`, `/meeting*`, `/analytics*`, `/automation/run-all`, `/email/*`, `/ai/*`, `/conversations/*`), které chybí; původní implementace je v git historii (`git show 6dbe203:backend/src/index.ts`).

## 2. Příkazy projektu

Všechny příkazy byly při analýze spuštěny (Node v22) a fungují, pokud není uvedeno jinak.

- **Instalace (kořen):** `cd /home/cowley/Documents/Github/Inzerty && npm ci`
- **Instalace (backend):** `cd backend && npm install` (`npm ci` zatím selhává – nesoulad lockfile, bod 13)
- **Spuštění backendu:** `cd backend && npm start` (= `tsx src/index.ts`, API `http://localhost:3001`, WS `ws://localhost:3002`); vývoj `npm run dev` (`tsx watch`)
- **Spuštění frontendu:** v kořeni `npm run dev` (http://localhost:5173); náhled buildu `npm run preview`
- **Spuštění všeho:** `./start-vse.sh` (spustí Ollamu, backend, frontend; obsahuje starou pevnou cestu – před použitím ověř, bod 22)
- **Zastavení:** `./stop.sh`
- **Build frontendu:** `npm run build` (Vite → `dist/`, prošel). Backend se nebuildí (`tsx`).
- **Testy:** v kořeni `npm test` (`vitest run`; zachytí i backendové testy, 45 testů, prošly); backend samostatně `cd backend && npm test` (`vitest run --pool=forks --no-file-parallelism`, 25 testů, prošly); pokrytí `npm run test:coverage` (kořen i backend)
- **Typová kontrola:** `cd backend && npx tsc --noEmit -p .` (nyní 3 chyby: `BaseScraper.ts:301`, `matching.service.test.ts:73,109`); `npx tsc --noEmit` v kořeni nyní selhává kvůli zahrnutí backendu (bod 11). Skript `typecheck` zatím neexistuje.
- **Lint:** neexistuje (ESLint/Prettier nejsou nakonfigurovány). Nevymýšlej ho; případné zavedení řeš jako nový bod v `opravy-todo.md`.
- **Pomocný sken nedokončených funkcí:** `npm run scan:incomplete`
- **Audit závislostí:** `npm audit --omit=dev` (kořen i `backend/`)
- **Ověření, že projekt funguje:** (1) `cd backend && npm test` a `cd .. && npm test` bez chyb; (2) `npm run build` projde; (3) `cd backend && npm start`, pak `curl -s http://localhost:3001/ollama/status` vrátí JSON a `curl -s http://localhost:3001/settings` vrátí `ollamaUrl`/`ollamaModel`; (4) `npm run dev` a otevři http://localhost:5173 – v konzoli prohlížeče nesmí být chyby načtení.
- **Nespouštěj:** `POST /database/clear`, `./stop.sh` a `pkill` skripty na stroji uživatele, `scrape-all` proti živému Bazoši bez výslovného zadání (zatěžuje cizí server, viz bod 9).

## 3. Základní nastavení práce

- Pracuj vždy s aktuálními soubory z disku nebo z repozitáře (`git pull`, `git status`), ne ze zastaralé paměti ani z předchozích výstupů.
- Cíl je maximální autonomie a minimum komunikace; tokeny věnuj analýze a opravám, ne konverzaci.
- Jazyk komunikace, komentářů v `opravy-todo.md` a commit zpráv: **čeština**. Identifikátory v kódu zůstávají tak, jak je projekt používá (převážně angličtina, uživatelské texty česky).
- Nic si nevymýšlej; co nelze zjistit ze souborů projektu, zapiš jako „neznámé“.
- Tajemství (`backend/.env`, tokeny, hesla) nikdy nevypisuj do odpovědí, logů ani commitů.

## 4. Postup práce s opravy-todo.md

1. Přečti `opravy-todo.md`.
2. Najdi naposledy označený bod (`[x]` nebo `[~]`) a ověř, že je skutečně hotový a funkční – nevěř zaškrtnutí, zkontroluj kód a spusť příslušné testy/příkaz z pole „Ověření“.
3. Pokud není hotový, dokonči ho. Pokud je, pokračuj dalším bodem `[]` v pořadí (shora, respektuj pole „Závislosti“).
4. Po dokončení označ bod `[x]`, vyplň „Poznámka po dokončení“ (co a kde se změnilo, výsledek ověření) a aktualizuj „Poslední aktualizace“ (formát `RRRR-MM-DD`). Rozpracovaný bod označ `[~]`.
5. Nový objevený problém přidej jako nový bod se správnou prioritou (P1/P2/P3), typem a strukturou (Soubor/funkce, Popis problému, Navržené řešení, Ověření, Závislosti, Poznámka po dokončení); číslování nepřeskakuj a nepřečíslovávej existující body.
6. Pokračuj, dokud je co dělat nebo dokud nenarazíš na úkol, který sám nezvládneš (viz bod 5 a 6 tohoto souboru). Body s `[MANUÁLNĚ]` rozděl: kódovou část proveď, ruční část předej jako návod.
7. Existující obsah a stav bodů nikdy nemaž; duplicity neslučuj bez ověření.

## 5. Eskalace úkolů, které AI sama nezvládne

Nikdy neodpovídej jen „to nemůžu“. Zvol jednu cestu:

- **Lze v terminálu** → samostatný, soběstačný prompt pro CLI AI v bloku `### PROMPT PRO CLI AI … ### KONEC PROMPTU` s absolutní cestou k projektu, kontextem, konkrétními kroky, ověřením úspěchu a požadavkem na zachycení stdout + stderr a krátké shrnutí.
- **Nelze v terminálu** → návod pro úplného začátečníka v bloku `### NÁVOD KROK ZA KROKEM … ### KONEC NÁVODU` (přesné kliknutí nebo příkaz, co se má objevit po každém kroku, řešení typických problémů, konkrétní znak úspěchu, žádost o výsledek zpět).

Prompty a návody vždy jako samostatný, kopírovatelný blok.

### Šablona A – prompt pro CLI AI

```
### PROMPT PRO CLI AI
Kontext: Projekt Inzerty (React 19 + Vite frontend, Node/Express 5 + SQLite/PostgreSQL backend), kořen: /home/cowley/Documents/Github/Inzerty/. Pracuj česky, autonomně, bez doptávání.
Cíl: «jedna věta, co se má dosáhnout»
Kroky:
1. cd /home/cowley/Documents/Github/Inzerty && git status && git pull
2. «konkrétní příkaz nebo úprava souboru s cestou»
3. «další krok»
Ověření úspěchu: «příkaz a očekávaný výstup, např. "cd backend && npm test" → "Tests 25 passed"»
Zachyť celý stdout + stderr příkazů z ověření a na konci napiš shrnutí maximálně 5 řádků: co se změnilo, výsledek ověření, případné chyby.
Nemaž data, nespouštěj POST /database/clear, nevypisuj obsah backend/.env.
### KONEC PROMPTU
```

**Příklad pro tento projekt (bod 13 – synchronizace lockfile backendu):**

```
### PROMPT PRO CLI AI
Kontext: Projekt Inzerty, kořen: /home/cowley/Documents/Github/Inzerty/. Pracuj česky, autonomně, bez doptávání.
Cíl: Opravit nesoulad backend/package-lock.json s backend/package.json, aby fungoval "npm ci".
Kroky:
1. cd /home/cowley/Documents/Github/Inzerty && git status && git pull
2. cd backend && npm install
3. cd backend && npm ci
4. cd backend && npm test
5. cd backend && npm audit --omit=dev
6. git add backend/package-lock.json && git commit -m "Oprava: synchronizace backend/package-lock.json"
Ověření úspěchu: "npm ci" skončí bez chyby EUSAGE, "npm test" ukáže "Tests 25 passed", "npm audit --omit=dev" nehlásí high/critical (jinak vypiš seznam balíčků).
Zachyť celý stdout + stderr všech příkazů a na konci napiš shrnutí maximálně 5 řádků.
### KONEC PROMPTU
```

### Šablona B – návod pro začátečníka

```
### NÁVOD KROK ZA KROKEM
Cíl: «co bude na konci hotové»
Co potřebuješ: «účet, program, přístup»
Krok 1: «přesné kliknutí / příkaz»
  → Mělo by se objevit: «co uvidíš»
  → Když ne: «typický problém a jeho řešení»
Krok 2: …
Znak úspěchu: «konkrétní viditelný výsledek»
Pošli mi zpět: «screenshot / výstup příkazu / text chyby»
### KONEC NÁVODU
```

**Příklad pro tento projekt (bod 1 – změna hesla PostgreSQL po úniku z `.env`):**

```
### NÁVOD KROK ZA KROKEM
Cíl: Změnit heslo databázového uživatele inzerty_user, protože staré heslo bylo veřejně v repozitáři.
Co potřebuješ: Linuxový terminál na počítači, kde běží PostgreSQL, a uživatele s právem sudo.
Krok 1: Otevři terminál (Ctrl+Alt+T) a zadej: sudo -u postgres psql
  → Mělo by se objevit: řádek začínající "postgres=#"
  → Když ne: "command not found" znamená, že PostgreSQL není nainstalován – napiš mi to.
Krok 2: Zadej (nové heslo vymysli dlouhé, náhodné; nahraď text mezi apostrofy): ALTER USER inzerty_user WITH PASSWORD 'NOVE_DLOUHE_HESLO'; a stiskni Enter
  → Mělo by se objevit: ALTER ROLE
Krok 3: Zadej \q a Enter (opustíš psql).
Krok 4: Otevři soubor /home/cowley/Documents/Github/Inzerty/backend/.env v textovém editoru a v řádku DATABASE_URL nahraď staré heslo novým. Ulož.
Krok 5: V terminálu: cd /home/cowley/Documents/Github/Inzerty/backend && npm start
  → Mělo by se objevit: "Databáze inicializována" a "REST API běží na http://localhost:3001"
  → Když se objeví "password authentication failed": heslo v .env se neshoduje s tím z kroku 2 – oprav ho.
Znak úspěchu: backend nastartuje bez chyby autentizace.
Pošli mi zpět: poslední 10 řádků výstupu z kroku 5 (bez hesla!).
### KONEC NÁVODU
```

## 6. Rozhodovací tabulka

| Situace | Postup |
|---|---|
| Zvládneš sám (úprava kódu, testy, commit v repozitáři, dokumentace) | Proveď bez komentáře |
| Vyžaduje terminál mimo tvé možnosti (přístup k lokálnímu PostgreSQL/Ollamě, spuštění `start-vse.sh`, nástroje na stroji uživatele) | Prompt pro CLI AI (šablona A) |
| GUI, fyzická akce, externí služba nebo účet (Telegram bot, Google Sheets/Cloud, SMTP účet, rotace hesel, přepis git historie na GitHubu, kontrola UI v prohlížeči) | Návod pro začátečníka (šablona B) |

## 7. Komunikační zásady

- Žádná shrnutí „co jsem udělal“ bez vyžádání, žádné omluvy ani úvahy nahlas.
- Nedomýšlej kontext: nejdřív hledej v souborech projektu (`README.md`, `QWEN.md`, `todo.md`, `CHANGELOG.md`, `dokumentace/`, git historie), teprve pak se zeptej.
- Prompty a návody vždy jako samostatný, kopírovatelný blok.
- Výstup na konci práce: krátké shrnutí jen pokud o něj uživatel požádal.

## 8. Pravidla kvality

- Po každé úpravě ověř funkčnost: relevantní testy (`cd backend && npm test`, `npm test`), `npm run build`, u backendu `npx tsc --noEmit -p backend` (nesmí přibýt chyby) a případně spuštění a `curl` dotaz na změněný endpoint.
- Neměň nic mimo rozsah bodu bez zápisu do `opravy-todo.md` (nový bod se správnou prioritou).
- Před rozsáhlou změnou (více souborů, schéma DB, smazání/přesun souborů) udělej Git commit nebo zálohovou větev (`git switch -c zaloha/RRRR-MM-DD`). Commit zprávy česky, jeden bod = jeden commit.
- Před změnou schématu DB: zálohuj SQLite soubor (`cp backend/src/inzerty.db /tmp/inzerty.db.bak`) a udržuj kompatibilitu s oběma databázemi (SQLite i PostgreSQL – každá repository funkce má obě větve `usingPostgres()`).
- Nové chování pokryj testem; backend testy nesmí zapisovat do vývojové databáze (bod 12).
- Tajemství nikdy do gitu; `git status` před commitem zkontroluj, že nepřibyly `.env`, `*.db`, `scraped_data/`.

## 9. Specifika projektu

- **Konvence kódu:** TypeScript, ES moduly (`"type": "module"`), importy v backendu **s příponou `.js`** (`import x from './x.js'`) i pro `.ts` zdroj; Express 5 (async handlery propagují chyby); struktura routes → controllers → services → repositories; veřejný vstup do DB vrstvy je `backend/src/database.ts`; každá repository funkce obsahuje větev pro PostgreSQL (`pool.query` s `$1`) i SQLite (`db.run` s `?`) – parametrizované dotazy, nikdy skládání SQL z uživatelských hodnot (výjimka: `ALTER TABLE` v `database/init.ts` jen z konstant). Komponenty frontendu: funkční React + hooky, sdílené typy v `types.ts`. Logování přes `runtimeLogger`/`pushRuntimeLog` z `backend/src/utils/logger.ts`.
- **Citlivé oblasti:**
  - `backend/.env`, `DATABASE_URL`, tokeny Telegram/Discord/SMTP – nevypisovat, nevkládat do gitu.
  - `POST /database/clear` a `clearDatabase()` – nevratné mazání; testuj jen na dočasné DB.
  - Scraper (`BaseScraper`, `scraping.service.ts`): vždy zachovej jitter, rotaci User-Agentů, retry s exponenciálním backoffem a limity (`maxAdsPerType`); nikdy nezpůsob DoS cílového serveru; respektuj `robots.txt` a podmínky služby (bod 20); při testech používej HTML fixtury, ne živý server.
  - AI/Ollama: vždy bezpečný fallback při nedostupnosti (`MODE=auto`); nikdy nespoléhej na dostupnost Ollamy v testech (mockuj `ollamaManager`/`axios`).
  - Dimenze embeddingů: dříve chyba „different vector dimensions 384 and 2048“ – při změně modelu (`OLLAMA_MODEL`) přepočítej/ignoruj staré embeddingy v `ads.embedding`/`embedding_dim`.
  - Osobní údaje prodejců ve `scraped_data/*.json` a DB – nepublikovat.
- **Věci, kterých se nedotýkat bez zápisu do `opravy-todo.md`:** schéma DB (`database/schema.ts`, `init.ts`), `types.ts` (sdílený s backendem přes `../../../types.js`), `ScraperFactory`/`BaseScraper` rozhraní, formát odpovědí stávajících endpointů (frontend na ně spoléhá), `.github/skills/`, `refaktorovani/`, `dokumentace/` (historické dokumenty).
- **Pasti prostředí:** backend běží přes `tsx` bez typové kontroly – chyby typů se neprojeví za běhu, ověřuj `tsc`; kořenový `tsconfig.json` zahrnuje i `backend/` (bod 11); `npm test` v kořeni spouští i backendové testy; testy mění trackované `backend/src/inzerty.db` (po testech proveď `git checkout -- backend/src/inzerty.db`, dokud není hotov bod 12); zastaralé `backend/src/index.js` nesmí nahradit `index.ts` při spuštění; WebSocket běží na samostatném portu 3002; frontend má natvrdo `http://localhost:3001` (76 výskytů, bod 15).
- **Zvláštní pozornost (část 0):** nebyla zadána. Priorita podle analýzy: (1) bezpečnost – body 1–3, (2) obnovení chybějících endpointů – body 4–8, (3) ostatní podle pořadí v `opravy-todo.md`.
- **Plánované funkce (dle `todo.md`):** další platformy (Sbazar.cz, Mobilnet.cz, Aukro.cz), křížové porovnání, vlastní šablony zpráv, historie změn `match_meta` – řeš až po P1/P2.
