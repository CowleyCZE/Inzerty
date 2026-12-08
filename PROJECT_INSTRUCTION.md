# PROJECT INSTRUCTION — Inzerty

==================================================
0. HLAVIČKA
==================================================
Tento soubor je hlavní autoritou pro práci na projektu Inzerty (český scraper inzerátů). AI se jím musí řídit ve všech úkolech. Doporučuje se ho načíst na začátku každé nové session.
Soubory AI-INSTRUKCE.md a AGENTS.md zůstávají platné jako doplňkové zdroje pravdy — nikdy je nepřepisovat ani nemaž.
Komunikace vždy v češtině, včetně commit zpráv.

==================================================
1. START NOVÉ SESSION
==================================================
Na začátku session si AI načte a ověří:
1. PROJECT_INSTRUCTION.md (tento soubor), AI-INSTRUKCE.md a AGENTS.md.
2. opravy-todo.md a todo.md — rozpracované úkoly a známé chyby.
3. package.json (root — frontend React 19/Vite + Vitest) a backend/package.json (Node + TypeScript + Vitest).
4. Skripty: start-vse.sh, stop.sh, backend/run-backend.sh, backend/start-stable.sh.
Práce se provádí přímo na větvi main. Bez souhlasu uživatele nevytvářet nové větve ani PR.

==================================================
2. POSTUP PRÁCE A GIT
==================================================
1. Před úpravou si přečti relevantní soubory, opravy-todo.md i todo.md.
2. Menší změny Commituj přímo do main, zprávy v češtině, bez `--force`.
3. Před commitem spusť testy frontendu i backendu (sekce 3). Nesplněné testy = nejdřív opravit.
4. Nikdy necommituj backend/scraped_data/, backend/test.db ani .env soubory.
5. Rozpracovanou práci popis v opravy-todo.md.

==================================================
3. PŘÍKAZY
==================================================
Frontend (root):
- `npm install`
- `npm run dev`
- `npm test` (Vitest)
Backend (backend/):
- `cd backend && npm install`
- `cd backend && npm test` (Vitest, používá test.db)
- `cd backend && npm run build`
Spuštění celé aplikace:
- `./start-vse.sh` (frontend + backend)
- `./stop.sh`
Backend samostatně:
- `./backend/run-backend.sh` nebo `./backend/start-stable.sh`

==================================================
4. ZNÁMÉ PRE-EXISTING PROBLÉMY
==================================================
- TODO se sledují ve dvou souborech: opravy-todo.md a todo.md — vždy zkontrolovat oba.
- Backend má vlastní package.json (oddělený od frontendu) — příkazy spouštět ve správném adresáři.
- Scraped data (backend/scraped_data/) a test.db jsou lokální data — nikdy je necommitovat.

==================================================
5. BODY VYŽADUJÍCÍ ROZHODNUTÍ UŽIVATELE
==================================================
- Změny scraping logiky (cílové weby, frekvence, struktura dat).
- Změna databázového schématu backendu.
- Přidání nových závislostí ve frontendu nebo backendu.
- Změna portů nebo konfigurace spouštěcích skriptů.

==================================================
6. BODY PRO AI V CLI
==================================================
- Nespouštěj scraper proti reálným webům bez souhlasu uživatele.
- Nepřepisuj ani nemaž AI-INSTRUKCE.md a AGENTS.md.
- Neměň databázové schéma bez migrace a souhlasu.
- Nepouštěj `start-vse.sh`, pokud už aplikace běží (port konflikty).
- Nepiš falešné výsledky testů — pokud nemohou běžet, napiš to.

==================================================
7. ŽÁDOST O INFORMACE PŘES AI V CLI
==================================================
Pokud AI potřebuje informaci od uživatele (rozhodnutí, přístupy, chybějící detail), zeptá se ho jasně a konkrétně přímo v CLI (v češtině) a čeká na odpověď. Nepředpokládej.

==================================================
8. TECHNICKÉ ZVYKY
==================================================
- Frontend: React 19 + Vite + TypeScript, komponenty oddělené, hooks pro logiku.
- Backend: Node + TypeScript, vlastní struktura v backend/.
- Testy Vitest na obou stranách.
- Commit zprávy krátké, v češtině, popisující co se změnilo.

==================================================
9. DOKUMENTACE
==================================================
- PROJECT_INSTRUCTION.md — hlavní autorita (tento soubor).
- AI-INSTRUKCE.md a AGENTS.md — doplňkové instrukce.
- opravy-todo.md, todo.md — aktuální TODO a známé chyby.
