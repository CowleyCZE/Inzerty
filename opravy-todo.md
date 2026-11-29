# Opravy a vylepšení – Inzerty (Český Inzertní Scraper UI / Bazoš Arbitráž)

Poslední aktualizace: 2026-11-29
Legenda: [] nehotovo | [~] rozpracováno | [x] hotovo
Priority: P1 kritické | P2 důležité | P3 vylepšení

## Souhrn

Aplikace (React 19 + Vite frontend, Node/Express 5 + SQLite/PostgreSQL backend, Ollama) má funkční jádro: scraping Bazoš CZ/SK, porovnání nabídka×poptávka, arbitrážní skóre. Testy procházejí (backend 25/25, root 45/45) a frontend se buildí. Hlavní riziko: refaktoring z 2026-03-21 (commity de527a4, fe51206) smazal z `backend/src/index.ts` zhruba 100 endpointů (index.ts měl 4833 řádků, nyní 77) a frontend na ~35 z nich dál volá – většina "hotových" funkcí v README/todo.md (fraud, priority, vyjednávání, deals, schůzky, e-mail, analytika, automation) je v UI nefunkční. Druhé riziko: API bez autentizace s otevřeným CORS a mazáním DB, commitnutý `backend/.env` s přihlašovacími údaji k DB a tajemství vracená v plaintextu.

Poznámky k ověření (stav analýzy): analýza proběhla v čistém klonu repozitáře (`ca62d9b`), lokální cesta `/home/cowley/Documents/Github/Inzerty/` nebyla dostupná. Backend `npm ci` selhává (lockfile nesouhlasí s package.json). Chování v prohlížeči (UI) nebylo spuštěno – body označené [OVĚŘIT] vyžadují kontrolu za běhu.

## Body

### P1 – kritické

1. [x] Odstranit `backend/.env` a databázové soubory z gitu, rotovat heslo (P1, typ: bezpečnost)
    - Soubor/funkce: `backend/.env` (commitnut, obsahuje `DATABASE_URL` s heslem `inzerty_password`), `.gitignore` (neobsahuje `.env`, `*.db`), `backend/src/database/connection.ts:52` (výchozí fallback `postgres:postgres@localhost`)
    - Popis problému: Přihlašovací údaje k PostgreSQL jsou ve verzovacím systému a veřejném repozitáři. Tracked jsou i `backend/src/inzerty.db`, `backend/test.db` a `backend/scraped_data/*.json` (reálná data inzerátů, osobní údaje prodejců).
    - Navržené řešení: (1) `git rm --cached backend/.env backend/src/inzerty.db backend/test.db`; (2) přidat do `.gitignore`: `.env`, `.env.*`, `!.env.example`, `*.db`, `*.db-journal`, `backend/scraped_data/`; (3) vytvořit `backend/.env.example` bez tajemství; (4) v `connection.ts` odstranit fallback s heslem a při `DB_CLIENT=postgres` bez `DATABASE_URL` vyhodit srozumitelnou chybu; (5) [MANUÁLNĚ] změnit heslo uživatele `inzerty_user` v PostgreSQL (`ALTER USER inzerty_user WITH PASSWORD '...'`) a případně přepsat historii (git filter-repo/BFG) – historie už heslo obsahuje.
    - Ověření: `git ls-files | grep -E '\.env$|\.db$'` nevrací nic; `git check-ignore backend/.env` vrací cestu; backend nastartuje s lokálním `.env`.
    - Závislosti: žádné
    - Poznámka po dokončení: `git ls-files` už neobsahuje žádný `.env` ani `.db` (odstraněno `backend/.env`, `backend/src/inzerty.db` dříve; v tomto kroku `backend/test.db` a `.vs/…/*.db`). `.gitignore` má `.env`, `.env.*`, `*.db`; vytvořen `backend/.env.example` bez tajemství; `backend/src/database/connection.ts` už nemá fallback `postgres:postgres@localhost` – při `DB_CLIENT=postgres` bez `DATABASE_URL` hodí srozumitelnou chybu. [MANUÁLNĚ] zůstává: rotace hesla `inzerty_user` v PostgreSQL a případný přepis git historie (historie heslo stále obsahuje) – návod viz bod 5 AI-INSTRUKCE.md.

2. [x] Přidat autentizaci API, omezit CORS a zabezpečit destruktivní endpointy (P1, typ: bezpečnost)
    - Soubor/funkce: `backend/src/app.ts:9-11` (`cors()` bez omezení, `express.json({limit:'50mb'})`), `backend/src/app.ts:24-34` (`POST /ws/test` bez ochrany), `backend/src/routes/database.routes.ts` (`POST /database/clear` bez ochrany), `backend/src/index.ts` (naslouchá na všech rozhraních)
    - Popis problému: Kdokoli v síti (nebo web otevřený v prohlížeči – CSRF přes CORS `*`) může smazat celou databázi, spouštět scraping, rozesílat notifikace a měnit konfiguraci. Limit 50 MB usnadňuje DoS.
    - Navržené řešení: (1) middleware kontrolující hlavičku `X-API-Key` proti `API_TOKEN` z `.env` (frontend ho posílá přes centrální API klienta – viz bod 15); (2) `cors({ origin: process.env.CORS_ORIGINS?.split(',') ?? ['http://localhost:5173'] })`; (3) `app.listen(PORT, '127.0.0.1')` ve výchozím stavu; (4) limit JSON snížit na `1mb` (export a bulk akce vyžadují max. pár MB – případně zvýšit jen pro konkrétní routy); (5) `/database/clear` vyžadovat tělo `{ confirm: 'SMAZAT' }`; (6) `/ws/test` zapnout jen při `NODE_ENV !== 'production'`.
    - Ověření: `curl -X POST localhost:3001/database/clear` bez tokenu vrací 401; s tokenem a bez `confirm` 400; test v `backend/src/api.test.ts` pokrývá 401/403 a CORS.
    - Závislosti: žádné
    - Poznámka po dokončení: `backend/src/app.ts` používá `cors(corsOptions)` (whitelist originů z `CORS_ORIGINS`), JSON/urlencoded limit 1 MB a middleware `requireApiKey` nad všemi API routami (`/health` zůstává otevřený). `POST /database/clear` vyžaduje tělo `{ confirm: 'SMAZAT' }` (jinak 400), `POST /ws/test` vrací 404 v produkci, server naslouchá na `127.0.0.1` (přepíše `HOST`). Nové testy v `backend/src/api.test.ts` pokrývají 401/400/200 a CORS (backend 44/44 zelených). Smoke test: bez tokenu 401, bez confirm 400.

3. [x] Nevracet a nelogovat tajemství v konfiguračních endpointech (P1, typ: bezpečnost)
    - Soubor/funkce: `backend/src/controllers/alerts.controller.ts:8-27` (`telegramBotToken`, webhooky se vracejí v `GET /alerts/config`), `backend/src/controllers/export.controller.ts:8-47` (`apiKey`, `webhookUrl`), `Object.assign(config, req.body)` (mass assignment libovolných klíčů)
    - Popis problému: Tokeny se vrací v čitelné podobě každému volajícímu a `Object.assign` dovolí přepsat jakýkoli klíč. Konfigurace je jen v paměti (po restartu se ztratí).
    - Navržené řešení: whitelist povolených klíčů při ukládání; v `GET` vracet tajné hodnoty maskované (`****1234`) + příznak `isSet`; při prázdném/maskovaném poli v `POST` ponechat původní hodnotu; tajemství číst preferenčně z `process.env` a perzistovat v DB (tabulka nastavení, viz bod 17).
    - Ověření: `curl localhost:3001/alerts/config` nevrací celý token; po uložení a restartu backendu konfigurace zůstane.
    - Závislosti: 2
    - Poznámka po dokončení: Konfigurace alertů i Sheets se perzistuje v DB (`alert_settings`, `export_settings`). Nový `backend/src/utils/secrets.ts` (`maskSecret`, `isMasked`, `mergeConfig`, `maskConfig`) je zapojen do `alerts.controller.ts` i `export.controller.ts`: GET odpovědi vrací tajemství maskované (`••••poslední4`) + příznaky `has*`; POST slije tělo přes whitelist polí (bez `Object.assign` i prototype pollution) a maskované/prázdné tajné hodnoty ponechají původní uloženou hodnotu. `npx tsc --noEmit -p backend` 0 chyb, backend testy 44/44.

4. [x] Opravit rozbité cesty existujících endpointů (match-meta GET, reports/daily, api/status) (P1, typ: chyba funkce)
    - Soubor/funkce: `backend/src/routes/match-meta.routes.ts:10-11` (existuje jen `POST /match-meta` a `GET /match-meta/reports/daily`), frontend volá `GET /match-meta`, `GET /reports/daily`, `GET /api/status` (`hooks/useMatchMeta.ts`, `components/ResultsDisplay.tsx`, `components/ServerStatus.tsx`)
    - Popis problému: Frontend volá cesty, které backend nemá nebo má jinde; načtení metadat (status, poznámky, priority karet) a denní report končí 404.
    - Navržené řešení: přidat `router.get('/', ...)` v match-meta routes (využít `getAllMatchMeta` z `matches.repository.ts`), přidat alias `GET /reports/daily` (nebo opravit URL ve frontendu), přidat `GET /api/status` (`{ ok, db, ollama, uptime }`). Dohledat přesné volání grepem `grep -rn "localhost:3001" hooks components`.
    - Ověření: nový test v `backend/src/api.test.ts` pro všechny tři cesty (200 + očekávaný tvar); v UI se po reloadu zachovají statusy karet.
    - Závislosti: žádné
    - Poznámka po dokončení: Přidán `GET /match-meta` (`match-meta.controller.ts` `getAll` přes `getAllMatchMeta`, routa v `match-meta.routes.ts`); `GET /reports/daily` existuje (mounted `/reports`); status řeší frontend přes `GET /health` (existuje, ServerStatus.tsx ho volá; `/api/status` aktuální frontend nevolá). Nové testy v `api.test.ts`: POST+GET `/match-meta`, `GET /reports/daily`, `GET /health` – 200 s očekávaným tvarem.

5. [~] Obnovit API pro detekci podvodů `/fraud/*` (P1, typ: chyba funkce)
    - Soubor/funkce: chybí `backend/src/routes/fraud.routes.ts` + `controllers/fraud.controller.ts`; repozitář existuje (`database/repositories/fraud.repository.ts`), AI logika `services/ai.service.ts`; frontend: `components/FraudDashboard.tsx`, `FraudAnalyzer.tsx`, `FraudReport.tsx`, `FraudThresholdsPanel.tsx`, `SellerReputationPanel.tsx`, `hooks/useFraudThresholds.ts`
    - Popis problému: Volané endpointy `/fraud/thresholds` (GET/POST), `/fraud/flags`, `/fraud/report`, `/fraud/analyze-full`, `/fraud/seller-reputation/:id`, `/fraud/resolve/:id` v routeru neexistují. Původní implementace je v git historii (`git show 6dbe203:backend/src/index.ts`).
    - Navržené řešení: z commitu `6dbe203` vytáhnout logiku jednotlivých handlerů, rozdělit na controller/routes ve stylu stávajících souborů, registrovat v `routes/index.ts`, ošetřit vstupy (viz bod 24). Funkce repozitáře už jsou exportované přes `database.ts`.
    - Ověření: test pro každý endpoint (supertest, dočasná DB); komponenta FraudDashboard se načte bez chyby v konzoli.
    - Závislosti: 2
    - Poznámka po dokončení: (rozpracováno) Routes/controller obnoveny (`fraud.routes.ts`, `fraud.controller.ts`), registrovány v `routes/index.ts`; smoke test nad `app` vrátil 200 pro `/fraud/thresholds` i `/fraud/flags`. Chybí per-endpoint supertest pokrytí (v rámci bodu 29) a kontrola v UI.

6. [~] Obnovit API priorit `/priority/*` (P1, typ: chyba funkce)
    - Soubor/funkce: chybí routes/controller; frontend: `components/PriorityDashboard.tsx`, `MatchPriority.tsx`, `PriorityWeightsPanel.tsx`, `UserCapacityPanel.tsx`, `AutoPrioritizationPanel.tsx`, `RealMarketTrendsPanel.tsx`, `HistoricalAccuracyPanel.tsx`, hooky `usePriorityDashboard.ts`, `usePriorityWeights.ts`, `useUserCapacity.ts`
    - Popis problému: Neexistují `/priority/weights`, `/priority/user-capacity`, `/priority/auto-prioritization`, `/priority/dashboard`, `/priority/calculate`, `/priority/recalculate-all`, `/priority/market-trends`, `/priority/historical-accuracy`, `/priority/:matchKey`.
    - Navržené řešení: obnovit z historie (`git show 6dbe203:backend/src/index.ts`), využít `settings.repository.ts` (`priority_weights`), `ml-models.repository.ts`, `negotiation-patterns.repository.ts`; sladit tvary odpovědí s TypeScript typy v `types.ts`.
    - Ověření: supertest pro každý endpoint; PriorityDashboard zobrazí data bez chybové hlášky.
    - Závislosti: 2
    - Poznámka po dokončení: (rozpracováno) Routes/controller obnoveny; smoke test vrátil 200 pro `/priority/dashboard` i `/priority/weights`. Chybí per-endpoint supertest pokrytí a kontrola v UI.

7. [~] Obnovit API vyjednávání, AI zpráv a konverzací (P1, typ: chyba funkce)
    - Soubor/funkce: chybí routes/controller; `services/ai.service.ts` (611 řádků, exportováno přes `services/index.ts`, ale nikde nepoužito v controllerech); frontend `components/NegotiationInterface.tsx`, `NegotiationHistory.tsx`, `AutoNegotiationSettings.tsx`, `ConversationDashboard.tsx`
    - Popis problému: Neexistují `/negotiation/{settings,stats,save,logs,counter,calculate,auto-counter,analyze-message}`, `/ai/generate-message`, `/conversations/history`.
    - Navržené řešení: nový `negotiation.controller.ts` + `ai.controller.ts` volající funkce z `ai.service.ts` a `negotiation.repository.ts`/`conversations.repository.ts`; při nedostupném Ollama vracet bezpečný fallback (požadavek z `QWEN.md`).
    - Ověření: supertest s mockem `ollamaManager`; ruční test: tlačítko generování zprávy vrátí text i při vypnuté Ollamě.
    - Závislosti: 2
    - Poznámka po dokončení: (rozpracováno) `negotiation.controller.ts`, `conversations.controller.ts` a routy obnoveny; smoke test 200 pro `/conversations/history`. Chybí testy s mockem `ollamaManager` pro `/negotiation/*` a `/ai/generate-message` a ruční ověření fallbacku v UI.

8. [~] Obnovit API obchodních stavů, analytiky a automatizace (`/deals/*`, `/analytics*`, `/automation/run-all`) (P1, typ: chyba funkce)
    - Soubor/funkce: chybí routes/controller; repozitáře `deal-states.repository.ts`, `analytics.repository.ts`; frontend `components/DealStateTracker.tsx`, `DealPipelineBoard.tsx`, `AutomationControls.tsx`, `hooks/useAutomation.ts`, `hooks/useAnalytics.ts`
    - Popis problému: Neexistují `/deals/pipeline`, `/deals/pipeline-board`, `/deals/:id/state`, `/analytics`, `/analytics/period/:p`, `/automation/run-all` (6 kroků: fraud, priority, state, follow-up, analytics, meeting).
    - Navržené řešení: po dokončení bodů 5–7 implementovat orchestrátor `automation.controller.ts` volající jednotlivé služby sekvenčně s per-krokovým výsledkem a chybou (jeden pád nesmí shodit celý běh).
    - Ověření: `POST /automation/run-all` vrací pole 6 kroků se stavem; test s prázdnou DB.
    - Závislosti: 5, 6, 7
    - Poznámka po dokončení: (rozpracováno) `deals.controller.ts` i `automation.controller.ts` (orchestrátor) obnoveny; smoke test `POST /automation/run-all` na prázdné DB vrátil 200. Chybí per-endpoint supertest (pole 6 kroků se stavem).

### P2 – důležité

9. [x] Opravit kompilační chybu `BaseScraper.updateConfig` (readonly `config`) (P2, typ: chyba kódu)
    - Soubor/funkce: `backend/src/scrapers/BaseScraper.ts:32,301`
    - Popis problému: `protected readonly config` se v `updateConfig()` přiřazuje → TS2540. Běží jen díky `tsx` (neprovádí typovou kontrolu); `ScraperFactory` ji kvůli aktualizaci konfigurace spoléhá.
    - Navržené řešení: odstranit `readonly` (nebo `Object.assign(this.config, config)` s hlubokým sloučením `scrapingOptions`/`selectors`, aby částečný update nepřepsal celé vnořené objekty).
    - Ověření: `cd backend && npx tsc --noEmit -p .` nevypíše chybu TS2540; `ScraperFactory.test.ts` zůstává zelený.
    - Závislosti: žádné
    - Poznámka po dokončení: Odstraněn `readonly` u `protected config` v `BaseScraper.ts`; `npx tsc --noEmit -p backend` je kompletně bez chyb (0), `ScraperFactory.test.ts` zelený.

10. [x] Opravit typy v testech matching service (P2, typ: chyba kódu)
    - Soubor/funkce: `backend/src/services/matching.service.test.ts:73,109`
    - Popis problému: Mock `getAllAdsByType` vrací neúplné objekty (chybí `price_value`, `location`, `image_url`, `ad_type`, …) → TS2345; testy tak nejsou typově ověřené.
    - Navržené řešení: vytvořit helper `makeAd(overrides): AdRow` s výchozími hodnotami a použít ho v mocích.
    - Ověření: `npx tsc --noEmit -p backend` bez chyb; `npm test` v `backend` zelený.
    - Závislosti: žádné
    - Poznámka po dokončení: V `matching.service.test.ts` přidán helper `makeAd(overrides): AdRow` s výchozími hodnotami všech polí; všechny mocky inzerátů ho používají. `npx tsc --noEmit -p backend` 0 chyb, backend testy 44/44 zelené.

11. [x] Oddělit typovou kontrolu frontendu a backendu (tsconfig) (P2, typ: vylepšení)
    - Soubor/funkce: `tsconfig.json` (kořen – nemá `include`/`exclude`, zahrnuje `backend/**` a hlásí desítky chyb kvůli chybějícím modulům), `backend/tsconfig.json`
    - Popis problému: `npx tsc --noEmit` v kořeni selže; typová kontrola není použitelná v CI. Backend navíc importuje `../../../types.js` z kořene.
    - Navržené řešení: do kořenového tsconfig přidat `"include": ["*.ts","*.tsx","components","hooks","services","utils"]` a `"exclude": ["backend","node_modules","dist"]`; přidat skripty `typecheck` (root i backend) do package.json.
    - Ověření: `npm run typecheck` projde v obou částech.
    - Závislosti: 9, 10
    - Poznámka po dokončení: Kořenový `tsconfig.json` má `include` (top-level .ts/.tsx, components, hooks, services, utils) a `exclude` (backend, node_modules, dist); v obou `package.json` je skript `typecheck`. `npm run typecheck` prochází v kořeni i backendu (0 chyb).

12. [x] Testy nesmí zapisovat do trackované databáze (P2, typ: chyba kódu)
    - Soubor/funkce: `backend/src/database/connection.ts:30-33` (pevná cesta `src/inzerty.db`), testy `ads.repository.test.ts`, `matches.repository.test.ts`, `api.test.ts`
    - Popis problému: Po spuštění testů je `git status` špinavý (`backend/src/inzerty.db` modifikován) – testy pracují s vývojovou DB nebo ji mění. Cesta k DB není konfigurovatelná (README uvádí `backend/inzerty.db`, kód používá `backend/src/inzerty.db`).
    - Navržené řešení: číst cestu z `SQLITE_PATH` (výchozí `backend/data/inzerty.db`), v `vitest.config.ts` nastavit `env: { SQLITE_PATH: ':memory:' }` nebo temp soubor; sjednotit dokumentaci.
    - Ověření: po `npm test` je `git status --short` prázdný; existující DB se nezmění (kontrolní součet `sha256sum` před/po).
    - Závislosti: 1
    - Poznámka po dokončení: `backend/src/database/connection.ts` čte `SQLITE_PATH` (výchozí `backend/data/inzerty.db`, adresář se vytvoří automaticky); `backend/vitest.config.ts` i kořenový `vite.config.ts` nastavují pro testy `SQLITE_PATH: ':memory:'`. Po `npm test` (kořen i backend) je `git status` čistý, žádná DB se nezmění (testy běží v paměti). README sjednoceno (`backend/data/inzerty.db`).

13. [x] Opravit nesoulad lockfile backendu a zranitelné závislosti (P2, typ: bezpečnost)
    - Soubor/funkce: `backend/package-lock.json`, `backend/package.json`, `package.json`
    - Popis problému: `cd backend && npm ci` selže (`Missing: esbuild@0.27.7 from lock file` – lockfile je nesynchronizovaný). `npm audit` hlásí zranitelnosti (root po instalaci 16: 1 nízká, 5 střední, 10 vysokých; backend: 2 střední + 2 vysoké – [OVĚŘIT] přesné rozdělení prod/dev při opravě). Verze Vitest/Vite/jsdom v package.json jsou velmi nové, ověřit kompatibilitu.
    - Navržené řešení: `cd backend && npm install` a commit lockfile; `npm audit --omit=dev` v obou částech, aktualizovat `@google/genai`, `axios`, `express`, `ws` na opravené verze; `npm audit fix` bez `--force`, breaking změny řešit zvlášť.
    - Ověření: `npm ci` v kořeni i `backend/` projde; `npm audit --omit=dev` nehlásí high/critical; testy zelené.
    - Závislosti: žádné
    - Poznámka po dokončení: `npm ci` nyní prochází v kořeni i backendu; `npm audit --omit=dev` hlásí 0 zranitelností v obou částech. Backend: upgrade `sqlite3` na ^6.0.1 (odstranilo kritické zranitelnosti tar/node-gyp z instalačního řetězce) a `ws` na ^8.23.1. Kořen: odebrání `@google/genai` (viz bod 16) odstranilo i zranitelné uuid/gaxios. Testy i build zelené.

14. [x] Odstranit zkompilované artefakty a duplicitní konstanty z repozitáře (P2, typ: vylepšení)
    - Soubor/funkce: `backend/src/index.js`, `index.js.map`, `index.d.ts`, `index.d.ts.map` (tracked, zastaralé – `index.js` je starý build, který by `node` spustil místo `index.ts`), `constants.ts` vs `constants.tsx`, `incomplete.json` (`{}`), `backend/matches_export.json` a `backend/src/matches_export.json`, `.vs/…/*.db`, `poznamkyInzerty.txt` (v `.gitignore`, přesto tracked)
    - Popis problému: Mrtvé a zavádějící soubory; `backend/package.json` má `"main": "index.js"`, což ukazuje na zastaralý build.
    - Navržené řešení: `git rm --cached` + `.gitignore`; sjednotit `constants.ts`/`constants.tsx` (zjistit, který import se skutečně používá, např. `geminiService.ts` importuje `../constants.ts`); opravit `main` v backend/package.json.
    - Ověření: `npm run build` a `npm test` v obou částech zelené; `git ls-files | grep -E '\.(js|map)$' | grep backend` je prázdné.
    - Závislosti: 1
    - Poznámka po dokončení: Z gitu odstraněny `backend/src/index.js` + mapy + `.d.ts`, `backend/matches_export.json`, `backend/src/matches_export.json`, `poznamkyInzerty.txt`, `incomplete.json`; `.gitignore` doplněn (`backend/scraped_data/`, `matches_export.json`, `incomplete.json`, build artefakty). `constants.ts` zůstává – `constants.tsx` ho re-exportuje a komponenty importují `../constants.tsx` (3×), nejsou duplicity. `backend/package.json` `main` opraveno na `src/index.ts`. Build i testy zelené.

15. [] Zavést centrální API klient a konfigurovatelnou adresu backendu (P2, typ: vylepšení)
    - Soubor/funkce: 76 výskytů `http://localhost:3001` v `components/`, `hooks/`, `services/`, `App.tsx`; `components/useWebSocket.ts:20` (`process.env.REACT_APP_WS_URL`)
    - Popis problému: Pevně zadané URL znemožňují nasazení mimo localhost, duplikují zpracování chyb a znemožňují přidat autentizační hlavičku (bod 2). `process.env.REACT_APP_*` je konvence Create React App; ve Vite se nenahrazuje a v prohlížeči `process` neexistuje → [OVĚŘIT] `ReferenceError` při načtení `useWebSocket.ts` (testy ho nezachytí – vitest běží v Node).
    - Navržené řešení: `services/apiClient.ts` s `const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3001'`, funkcemi `apiGet/apiPost`, přidáním `X-API-Key` a jednotným zpracováním chyb; WS URL z `import.meta.env.VITE_WS_URL`; `vite-env.d.ts` s typy; postupně nahradit všech 76 volání.
    - Ověření: `grep -rn "localhost:3001" components hooks services App.tsx` vrací jen `apiClient.ts`; v prohlížeči (`npm run dev`) konzole bez `ReferenceError`.
    - Závislosti: 2
    - Poznámka po dokončení:

16. [x] Opravit `geminiService.ts` (nedefinovaná proměnná, klíč ve frontendu, nepoužívaný soubor) (P2, typ: bezpečnost)
    - Soubor/funkce: `services/geminiService.ts:7-9`, `vite.config.ts` (neobsahuje `define` pro `VITE_API_KEY`)
    - Popis problému: `import.meta.env?.VITE_API_KEY || VITE_API_KEY` – pokud proměnná chybí, vyhodnocení holého identifikátoru `VITE_API_KEY` hodí `ReferenceError`. Každý `VITE_*` klíč je navíc vložen do veřejného bundlu. Soubor nemá žádné importy v kódu (nepoužitý).
    - Navržené řešení: pokud se Gemini nepoužívá → smazat soubor a závislost `@google/genai`; jinak přesunout volání do backendu (klíč v `backend/.env`) a odstranit `declare const VITE_API_KEY`.
    - Ověření: `grep -rn "VITE_API_KEY\|@google/genai" --include=*.ts --include=*.tsx --include=package.json .` je prázdné (nebo jen backend); build projde.
    - Závislosti: žádné
    - Poznámka po dokončení: `services/geminiService.ts` smazán (neměl žádné importy), `@google/genai` odebráno z `package.json` i lockfile; `VITE_API_KEY` se v repozitáři už nevyskytuje. `npm run build` prochází, root audit 0 zranitelností. (Deletion se technicky dostala do commitu pro bod 13 – souvisí s odebráním závislosti.)

17. [] Perzistovat konfiguraci alertů a Google Sheets a implementovat skutečné odesílání (P2, typ: chybějící funkce)
    - Soubor/funkce: `backend/src/controllers/alerts.controller.ts:7-43` ("Mock implementation", `test` a `notify` nic neodesílají), `backend/src/controllers/export.controller.ts:49-56` (`exportToSheets`, `exportToSheetsWebhook` jen vrací `updatedRows`)
    - Popis problému: README i todo.md uvádějí "Alerty Telegram/Email/Discord" a "Google Sheets integrace" jako hotové; backend jen předstírá úspěch (`sent: n`). Konfigurace žije v paměti procesu.
    - Navržené řešení: uložit konfiguraci do DB (`settings.repository.ts`), implementovat `sendTelegram` (Bot API `sendMessage`), `sendDiscord` (webhook), `sendEmail` (dle `email_settings`), Sheets webhook (`axios.post`) s timeoutem a ošetřením chyb; `notify` musí validovat `matches` (pole) a vracet skutečný počet odeslaných; Google Sheets API vyžaduje účet [MANUÁLNĚ].
    - Ověření: testy s mockem `axios`; ruční `POST /alerts/test` pošle zprávu na testovací Telegram chat (vyžaduje token – [MANUÁLNĚ]).
    - Závislosti: 3
    - Poznámka po dokončení:

18. [] Opravit WebSocket službu (přepisování klientů, únik předplatitelů, neautentizované `userId`) (P2, typ: chyba kódu)
    - Soubor/funkce: `backend/src/websocket.ts:28-55`
    - Popis problému: `clients` je `Map<userId, ws>` – druhé spojení se stejným `userId` (např. dva panely prohlížeče nebo `anonymous`) přepíše první a při zavření jednoho se smaže i záznam druhého; `userId` a `matchKeys` přicházejí z query stringu bez ověření (kdokoli odebírá notifikace cizího uživatele); chybí heartbeat/ping a limit spojení; WS port 3002 je mimo Express a mimo CORS/auth.
    - Navržené řešení: `Map<string, Set<Client>>`; při `close` odebírat jen konkrétní `ws`; ověřit token (`?token=`) stejnou logikou jako API; ping/pong každých 30 s s ukončením mrtvých spojení; max. počet `matchKeys`.
    - Ověření: unit test se dvěma spojeními stejného `userId`; zavření jednoho nezruší doručování druhému.
    - Závislosti: 2
    - Poznámka po dokončení:

19. [] Sjednotit `clearDatabase` pro SQLite a PostgreSQL a zabránit smazání nastavení (P2, typ: chyba logiky)
    - Soubor/funkce: `backend/src/database/init.ts:97-130`
    - Popis problému: PostgreSQL větev `TRUNCATE` maže jen 5 tabulek (`matches, match_meta, scrape_checkpoints, conversations, ads`), SQLite větev maže navíc `deal_states`, `followup_schedule`, `fraud_*`, `negotiation_history`, `deal_analytics` i `email_settings` a `email_templates` (uživatelské nastavení). Chování tedy závisí na databázi. Smazání přes PRAGMA foreign_keys OFF není v transakci (při chybě zůstane FK vypnuté).
    - Navržené řešení: společný seznam tabulek dat (bez nastavení a šablon), SQLite v transakci s `finally { PRAGMA foreign_keys = ON }`, PG `TRUNCATE ... CASCADE` se stejným seznamem.
    - Ověření: test: po `clearDatabase()` jsou tabulky dat prázdné, `email_templates` a `priority_weights` zůstanou; test běží na SQLite (PG ručně [MANUÁLNĚ]).
    - Závislosti: 12
    - Poznámka po dokončení:

20. [] Respektovat `robots.txt` a limity scraperu (P2, typ: chybějící funkce)
    - Soubor/funkce: `backend/src/scrapers/BaseScraper.ts`, `backend/src/services/scraping.service.ts`; `QWEN.md` ("Respektuj robots.txt")
    - Popis problému: V kódu není žádná práce s `robots.txt` (grep bez výsledku), přestože to projektové instrukce vyžadují; scraping 14 kombinací značka×typ s rotací UA a volitelnými proxy může porušovat podmínky Bazoše.
    - Navržené řešení: načíst a cachovat `robots.txt` cílové domény (`robots-parser` nebo vlastní jednoduchý parser), před požadavkem kontrolovat cestu; při `Disallow` přeskočit a zalogovat; globální limit požadavků za minutu per doména; v README upozornit na podmínky služby.
    - Ověření: unit test s fixture `robots.txt`; log obsahuje "přeskočeno dle robots.txt".
    - Závislosti: 9
    - Poznámka po dokončení:

21. [x] Validace vstupů a ochrana CSV exportu proti vložení vzorců (P2, typ: bezpečnost)
    - Soubor/funkce: `backend/src/controllers/export.controller.ts:19-34`, `alerts.controller.ts:35-38` (`matches.filter` při chybějícím `matches`), `matches.controller.ts` (`bulkUpdate`, `markSeen`), `settings.controller.ts`
    - Popis problému: `exportCsv` nevaliduje `rows`, hodnoty začínající `=`, `+`, `-`, `@` se zapíšou beze změny (CSV/formula injection ze scrapovaných titulků do Excelu/Sheets); neřetězcové hodnoty (objekty, `null`) se zapíší nesprávně; chybí validace čísel/enumů u match-meta.
    - Navržené řešení: sdílená validace (např. `zod`) pro všechna těla požadavků; v CSV prefixovat nebezpečné hodnoty apostrofem a escapovat nové řádky; vracet 400 s popisem chyby.
    - Ověření: test: titulek `=HYPERLINK("http://x")` je v CSV `'=HYPERLINK(...)`; `POST /alerts/notify` bez `matches` vrací 400.
    - Závislosti: žádné
    - Poznámka po dokončení: `rowsToCsv` v `export.controller.ts`: hodnoty začínající `=`, `+`, `-`, `@`, tabulátorem se prefixují apostrofem, nové řádky se nahrazují mezerou, objekty se serializují přes JSON. `POST /alerts/notify` bez pole `matches` (nebo s nečíselnými thresholdy) vrací 400; `POST /match-meta` validuje `matchKey`, `status` a `priority` (enumy, jinak 400). Nové testy v `api.test.ts` (backend 47/47).

22. [] Opravit provozní skripty s pevnou cestou a agresivním `pkill` (P2, typ: chyba kódu)
    - Soubor/funkce: `start-vse.sh`, `backend/run-backend.sh`, `backend/start-stable.sh`, `run-frontend.sh`, `stop.sh`, `start_app.sh`
    - Popis problému: Skripty obsahují `/home/cowley/Dokumenty/projekty/Inzerty`, ale projekt leží v `/home/cowley/Documents/Github/Inzerty/` → skripty selžou; `pkill -9 -f "tsx"`, `pkill -9 -f "vite"` a `pkill -9 -f "ollama"` zabije i cizí procesy, `kill -9` neumožní korektní zavření DB; `QWEN.md` a dokumentace uvádějí třetí cestu.
    - Navržené řešení: v každém skriptu `ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"`; zastavovat procesy podle PID souboru nebo portu (`lsof -ti:3001`) nejdřív `SIGTERM`, po timeoutu `SIGKILL`; sjednotit cesty v `QWEN.md`/dokumentaci.
    - Ověření: `./start-vse.sh` a `./stop.sh` funkční z libovolného pracovního adresáře; `grep -rn "Dokumenty/projekty" .` je prázdné (mimo historické dokumenty).
    - Závislosti: žádné
    - Poznámka po dokončení:

23. [] Obnovit API plánování schůzek `/meeting/*` a `/meetings/list` (P2, typ: chyba funkce)
    - Soubor/funkce: chybí routes/controller; `database/repositories/calendar.repository.ts`, `meeting-feedback.repository.ts`; frontend `components/MeetingScheduler.tsx`, `MeetingReminders.tsx`, `MeetingFeedbackForm.tsx`
    - Popis problému: Neexistují `/meeting/{suggest,schedule,send-reminder,feedback,complete/:id,cancel/:id}` ani `/meetings/list`; iCal export z README není dostupný.
    - Navržené řešení: obnovit z `git show 6dbe203:backend/src/index.ts`, návrh míst přes `ai.service.ts` s fallbackem na statický seznam, iCal přes ruční generování `VEVENT`.
    - Ověření: supertest pro schedule→list→complete; stažený `.ics` se otevře v kalendáři [MANUÁLNĚ].
    - Závislosti: 7
    - Poznámka po dokončení:

24. [] Obnovit API e-mailového nastavení a šablon `/email/*` (P2, typ: chyba funkce)
    - Soubor/funkce: chybí routes/controller; `settings.repository.ts` (`email_settings`, `email_templates`), frontend `components/EmailSettingsPanel.tsx`
    - Popis problému: Neexistují `GET/POST /email/settings` a `GET /email/templates`; panel e-mailů v nastavení nefunguje; hesla SMTP by se nesměla vracet (viz bod 3).
    - Navržené řešení: controller nad existujícím repozitářem, maskování hesla, validace e-mailových adres, odeslání přes `nodemailer` (nová závislost) jen po potvrzení.
    - Ověření: supertest uložení a načtení; odeslání testovacího e-mailu [MANUÁLNĚ] (SMTP účet).
    - Závislosti: 3
    - Poznámka po dokončení:

25. [x] Přidat odolné chování místo pokračování po `uncaughtException` (P2, typ: chyba kódu)
    - Soubor/funkce: `backend/src/index.ts:15-23,75-76` (`process.on('uncaughtException')` jen loguje, `process.stdin.resume()` drží proces naživu)
    - Popis problému: Po neošetřené výjimce proces pokračuje v nedefinovaném stavu (Node to nedoporučuje); `process.stdin.resume()` je hack, který navíc brání spuštění bez TTY pod některými správci procesů; shutdown handler nezavírá DB (`closeDbConnections` existuje) ani nemá timeout.
    - Navržené řešení: u `uncaughtException` zalogovat a ukončit se s kódem 1 (restart zajistí `start-stable.sh`/systemd/pm2), odstranit `stdin.resume()`, v `shutdown` volat `closeDbConnections()` a nastavit vynucený exit po 10 s; pro `unhandledRejection` ponechat log.
    - Ověření: ruční `kill -TERM <pid>` ukončí proces do 10 s a zapíše "Server bezpečně ukončen"; `tsx src/index.ts < /dev/null` zůstane běžet.
    - Závislosti: žádné
    - Poznámka po dokončení: `uncaughtException` po zalogování ukončí proces kódem 1; odstraněn `process.stdin.resume()`; `shutdown` volá `closeDbConnections()` a po 10 s vynucené ukončení. Ověřeno za běhu: `kill -TERM` → „Vypínám server…“ a „Server bezpečně ukončen.“ do 3 s, proces skončil.

### P3 – vylepšení

26. [x] Zpřístupnit provizi/náklady v arbitrážním výpočtu jako konfiguraci (P3, typ: chyba logiky)
    - Soubor/funkce: `backend/src/services/matching.service.ts:279` (`arbitrageScore - 400`), `:475` (`(arbitrageScore - 400) / 70`), `:496` (`arbitrageScore - 400`)
    - Popis problému: Konstanta 400 Kč (odhad nákladů) je třikrát natvrdo v kódu; uživatel ji nemůže změnit, závisí na ceně zboží (poštovné/provize), a pro levné telefony skóre zkresluje (`Math.max(0, …)` skryje ztrátu).
    - Navržené řešení: `const FIXED_COST_CZK = Number(process.env.ARBITRAGE_FIXED_COST ?? 400)` + do nastavení v DB; použít na všech třech místech; zahrnout do testů.
    - Ověření: unit test pro profit při ceně 400/401/1000 a při změně konstanty.
    - Závislosti: žádné
    - Poznámka po dokončení: Fixní náklady jsou nyní funkce `getFixedCostCzk()` (`ARBITRAGE_FIXED_COST`, výchozí 400, nečíselná hodnota → fallback 400) použitá na všech čtyřech místech (`expectedNetProfit`, oba `profitComponent`, `netProfit`); `computeOpportunityScore` exportováno pro testy. Nový test `matching.fixed-cost.test.ts` pokrývá ceny 400/500/1000 a změnu konstanty (backend 49/49, tsc 0 chyb). Uložení do DB nastavení zůstává navázáno na bod 17 (tabulka nastavení).

27. [] Zpřesnit `parsePrice` a `extractStorage` (okrajové případy) (P3, typ: chyba logiky)
    - Soubor/funkce: `backend/src/services/matching.service.ts:719-731`
    - Popis problému: `parsePrice` odstraní vše kromě číslic, čárky a pomlčky a nahradí jen první čárku: `"1,234,567"` → `1.234,567` → NaN; `"1500-2000 Kč"` vrátí 1500; `"Dohodou"`/`"V textu"` → null (správně); `extractStorage` bere první `\d{2,4}\s*gb` (RAM `8 GB` může být zvolena místo `256 GB`) a nepodporuje `TB`.
    - Navržené řešení: regex pro formát `1 500 Kč`, `1.500,-`, `1500,50`; u storage vybírat největší hodnotu z textu ≥ 16 GB a podporovat `TB`; pokrýt testy s tabulkou případů.
    - Ověření: test.each s ≥ 15 řetězci cen a titulků; `npm test` zelený.
    - Závislosti: žádné
    - Poznámka po dokončení:

28. [] Přidat CI (GitHub Actions) (P3, typ: vylepšení)
    - Soubor/funkce: chybí `.github/workflows/ci.yml` (existuje jen `.github/skills/`)
    - Popis problému: Žádná automatická kontrola testů, buildu a typů; commit "Test webhook automatic deployment" naznačuje deploy, ale konfigurace v repozitáři není ([neznámé]).
    - Navržené řešení: workflow s Node 22: `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, totéž v `backend/`, `npm audit --omit=dev --audit-level=high`.
    - Ověření: zelený běh na GitHubu pro pull request.
    - Závislosti: 11, 13
    - Poznámka po dokončení:

29. [] Rozšířit testy (kontrolery, scrapery, AI fallback, WebSocket, chybějící endpointy) (P3, typ: chybějící funkce)
    - Soubor/funkce: backend má 6 testovacích souborů / 25 testů, root 11 souborů / 45 testů (z nich 4 backendové duplicity díky `vitest run` v kořeni); netestováno: `BazosCZScraper`/`BazosSKScraper` parsování HTML (fixture), `ai.service.ts`, `websocket.ts`, `scraping.service.ts` (2 testy), většina controllerů a hooků
    - Popis problému: Nízké pokrytí; regrese z bodu 5–8 prošla bez zachycení.
    - Navržené řešení: fixture HTML z Bazoše pro parsery, mock Ollama (`axios`) pro AI větve a fallback, supertest pro každý nový router, `test:coverage` s prahem ≥ 60 % pro `backend/src/services` a `controllers`.
    - Ověření: `npm run test:coverage` v `backend/` splní práh.
    - Závislosti: 5, 6, 7, 8
    - Poznámka po dokončení:

30. [] Snížit počet `any` a sjednotit logování (P3, typ: vylepšení)
    - Soubor/funkce: 119 výskytů `: any`/`as any` v `backend/src`, `components`, `hooks`, `services`, `App.tsx` (např. `connection.ts:19` `postgresPool: any`, `websocket.ts` `data?: any`); 54× `console.log/error` v `backend/src` vedle `runtimeLogger`
    - Popis problému: Slabé typování skrývá chyby (viz TS7006 v `init.ts:71`, `ads.repository.ts:166`, `matches.repository.ts:238,265`); nekonzistentní logy neskončí v UI log panelu.
    - Navržené řešení: nainstalovat `@types/pg` a typovat `Pool`; typy odpovědí sdílet z `types.ts`; nahradit `console.*` voláním `runtimeLogger`; zapnout `noImplicitAny` (je-li vypnuto) a opravit výskyty.
    - Ověření: `grep -rnE ": any|as any" backend/src | wc -l` klesne pod 30; `npx tsc --noEmit` bez chyb.
    - Závislosti: 11
    - Poznámka po dokončení:

31. [] Uvést dokumentaci do souladu se skutečným stavem (P3, typ: vylepšení)
    - Soubor/funkce: `README.md`, `todo.md`, `dokumentace/` (17+ souborů, mimo jiné `npmtestbackend.txt`, `vystup*.txt`), `refaktorovani/`, `QWEN.md`, `SKILL.md`, `IMPLEMENTATION_AUDIT.md`
    - Popis problému: README uvádí chybné cesty (`backend/inzerty.db` vs skutečná `backend/src/inzerty.db`), překlepy v nadpisech ("Konfigurace v .en", ".e"), `curl … www.baos.cz`, tvrdí "pgvector" (embeddingy jsou ukládány jako `TEXT`, použití pgvector [neznámé] – ověřit v `database/schema.ts`), `todo.md` hlásí "Žádné známé problémy" a 100 % hotovo; logy z konzole jsou commitnuté v `dokumentace/`.
    - Navržené řešení: po dokončení bodů 4–8 aktualizovat README + `todo.md` (nahradit odkazem na `opravy-todo.md`), přesunout výstupy příkazů mimo repozitář, doplnit `.env.example` (viz bod 1).
    - Ověření: každý příkaz a cesta v README byly spuštěny podle návodu na čistém klonu.
    - Závislosti: 1, 8
    - Poznámka po dokončení:

32. [] Dokončit plánované scrapery a křížové porovnání platforem (P3, typ: chybějící funkce)
    - Soubor/funkce: `backend/src/scrapers/ScraperFactory.ts`, `todo.md` sekce "Plánované" (Sbazar.cz, Mobilnet.cz, Aukro.cz, cross-platform matching, unified scraping process), `BazosSKScraper.ts`
    - Popis problému: Implementován je jen Bazoš CZ a SK; ostatní platformy jsou jen v typu `AdSource`. Cena v EUR (SK) se při porovnání s CZK (CZ) nepřevádí ([OVĚŘIT] v `matching.service.ts` – hledat zpracování `currency`).
    - Navržené řešení: nejdřív normalizace měny (kurz z konfigurace), pak scraper po scraperu přes `BaseScraper`, každý s fixture testem.
    - Ověření: porovnání SK nabídky s CZ poptávkou počítá arbitráž ve stejné měně; test s kurzem 25 CZK/EUR.
    - Závislosti: 20, 29
    - Poznámka po dokončení:

33. [] Opravit skenovací nástroj nedokončených funkcí a jeho zápis do `incomplete.json` (P3, typ: vylepšení)
    - Soubor/funkce: `.github/skills/find-incomplete-functions/scan-incomplete.js`, `generate-implementation.js` (v `.gitignore`, přesto tracked), `package.json` skripty `scan:*`, `incomplete.json` (obsahuje jen `{}`)
    - Popis problému: Nástroj nenašel mock kontrolery z bodů 3 a 17 (`Mock implementation`, `Implementation would go here`) ani chybějící routes; výsledek `{}` vytváří falešný pocit úplnosti. Skripty `gen:templates:html` zapisují do `/tmp`.
    - Navržené řešení: doplnit vzory (`would go here`, `Mock`, `not implemented`, prázdná těla handlerů), přidat kontrolu "frontend URL ↔ backend route" (skript porovnávající `fetch('http://localhost:3001/...')` s `router.*`), spouštět v CI.
    - Ověření: `npm run scan:incomplete` hlásí alespoň `alerts.controller.ts` a `export.controller.ts`; po dokončení bodů 5–8 hlásí 0 chybějících routes.
    - Závislosti: 28
    - Poznámka po dokončení:
