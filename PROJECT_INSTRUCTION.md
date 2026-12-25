# PROJECT INSTRUCTION — Inzerty

==================================================
0. HLAVIČKA
==================================================
Tento soubor je hlavní autoritou pro práci na projektu Inzerty (český scraper inzerátů). AI se jím musí řídit ve všech úkolech. Doporučuje se ho načíst na začátku každé nové session.
AGENTS.md zůstává platný doplňkový zdroj. AI-INSTRUKCE.md, SKILL.md a
QWEN.md jsou od 2026-12-25 označené jako historické — nemazat bez souhlasu,
ale neřídit se jimi; aktualizace nebo historické označení po schválení
Cowleym je dovolené.
Komunikace vždy v češtině, včetně commit zpráv.

==================================================
1. START NOVÉ SESSION
==================================================
Na začátku session si AI načte a ověří:
1. PROJECT_INSTRUCTION.md (tento soubor), AGENTS.md, README.md a docs/
   (mcp-tools.md, muse-propojeni.md, manualni-kroky.md).
2. opravy-todo.md a todo.md jen jako historii — nejsou to aktuální úkoly.
3. package.json (root — frontend React 19/Vite + Vitest) a backend/package.json (Node + TypeScript + Vitest).
4. Skripty: start-vse.sh, stop.sh, backend/run-backend.sh, backend/start-stable.sh.
Práce se provádí přímo na větvi main. Bez souhlasu uživatele nevytvářet nové větve ani PR.

==================================================
2. POSTUP PRÁCE A GIT
==================================================
1. Před úpravou si přečti relevantní soubory a aktuální dokumentaci (README, docs/).
2. Menší změny Commituj přímo do main, zprávy v češtině, bez `--force`.
3. Před commitem spusť testy frontendu i backendu (sekce 3). Nesplněné testy = nejdřív opravit.
4. Nikdy necommituj backend/scraped_data/, backend/test.db ani .env soubory.
5. Rozpracovanou práci popis v CHANGELOG.md / docs/, ne v historických todo souborech.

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
- opravy-todo.md a todo.md jsou historické audity (2026-12-22), ne aktuální TODO.
- Backend má vlastní package.json (oddělený od frontendu) — příkazy spouštět ve správném adresáři.
- Scraped data (backend/scraped_data/) a test.db jsou lokální data — nikdy je necommitovat.

==================================================
5. BODY VYŽADUJÍCÍ ROZHODNUTÍ UŽIVATELE
==================================================
- Změny scraping logiky (cílové weby, frekvence, struktura dat). Schválený
  rámec: ranní digest ~7:30, inkrementální scrape Bazoš CZ max 1× denně,
  výchozí limit 100 inzerátů na značku+typ; další scraping jen s výslovným
  souhlasem Cowleyho.
- Změna databázového schématu backendu.
- Přidání nových závislostí ve frontendu nebo backendu.
- Změna portů nebo konfigurace spouštěcích skriptů.
- Odesílání zpráv protistranám: posílá je Muse přes prohlížeč (aplikace
  nemá Bazoš API), vždy podle pravidel šablon — bez prostředníka
  (prodávajícímu jako kupující, kupujícímu jako prodávající), bez osobního
  předání, dobírka, žádné formulace prozrazující, že telefon ještě nemá.
- Vzdálená aktualizace notebooku (inzerty_system_update) jen dvoufázově:
  dry-run, souhlas Cowleyho, confirm token. Destruktivní MCP operace (D)
  vždy dvoufázově s potvrzením.

==================================================
6. BODY PRO AI V CLI
==================================================
- Nespouštěj scraper proti reálným webům bez souhlasu uživatele.
- AI-INSTRUKCE.md/SKILL.md/QWEN.md jsou historické; nemaž je bez souhlasu a neřiď se jimi.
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
- AGENTS.md — doplňkové instrukce pro práci v repu.
- README.md — aktuální stav a funkce; CHANGELOG.md — historie změn.
- docs/mcp-tools.md — katalog 117 MCP nástrojů (R65/W42/X6/D4, write 113).
- docs/muse-propojeni.md — propojení Muse (Tailscale Serve jen /mcp).
- docs/manualni-kroky.md — stav manuálních bodů a rozhodnutí.
- docs/mcp-akceptace.md — akceptační matice REST ↔ MCP.
- AI-INSTRUKCE.md, SKILL.md, QWEN.md, todo.md, opravy-todo.md,
  IMPLEMENTATION_AUDIT.md, dokumentace/ — historické dokumenty.

==================================================
10. AKTUÁLNÍ PROVOZNÍ STAV (2026-12-25)
==================================================
- main i notebook na commitu 7f9ce39; testy backend 238/238, frontend 40/40.
- MCP v backendu + Tailscale Serve jen na /mcp
  (cowley-thinkbook-15-g2-itl.tail2e2abc.ts.net); REST 127.0.0.1:3001 a
  GUI localhost:5173 lokální na notebooku, notebook musí ráno běžet.
- Noční dávka 2026-12-24 (2eb648c): tržní cena, kalkulačka zisku, digest,
  auto follow-up +2 dny při contacted, čerstvost shod (staleRisk), historie
  cen (ad_price_history, offerPriceDrop), duplicity — zatím REST/MCP bez GUI.
- Scrapování: limit 100/značka+typ, checkpoint nezahazuje nové inzeráty
  z téhož dne ani za checkpoint URL. Bazoš SK jen ověřovací scrape,
  přepočet EUR→Kč 24,49 (EUR_CZK_RATE).
- Práh matchingu 85, SQLite (PostgreSQL experimentální), Ollama
  all-minilm:22m jen embeddingy, generativní model se neinstaluje.
- Automatizace: digest ~7:30 + follow-up sweep ~8:00 (jen návrh).
- Manuální body uzavřené kromě prvního reálného obchodu; odeslání zprávy
  protistraně zatím blokuje ověřovací platba Bazoše 1 Kč/rok.
