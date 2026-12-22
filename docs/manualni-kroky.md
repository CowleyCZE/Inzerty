# Manuální kroky pro Cowleyho

Kroky, které nemůže udělat Muse (chybí oprávnění, nebo jde o tajemství,
která smí znát jen Cowley). Každý krok je jednorázový; po dokončení ho
odškrtni v TODO listu auditu funkcí.

## 1. Rotace tajemství z historie repa

V historii repozitáře se dřív vyskytovala plaintext tajemství (mj. heslo
PostgreSQL). I když v aktuálním stromu žádná nejsou, kdokoli s historií
repa je může přečíst — proto se všechna taková tajemství musí **změnit
u zdroje**, ne jen smazat z kódu. Přepsání historie (git filter-repo)
rotaci nenahrazuje; dává smysl až po ní, pokud vůbec.

Zásady:

- Nové hodnoty zadávej jen lokálně na notebooku (`backend/.env`,
  `.env.local`, nastavení v GUI) — nikdy do chatu, GitHubu ani issues.
- U každé položky nejdřív vytvoř novou hodnotu, přepni na ni aplikaci,
  ověř funkčnost a teprve pak starou hodnotu zneplatni.
- Dlouhé náhodné klíče generuj lokálně, např. `openssl rand -hex 32`.

Co rotovat (pokud daná věc někdy existovala / byla v historii):

| Tajemství | Kde změnit | Kde aktualizovat |
|---|---|---|
| Heslo PostgreSQL | v PostgreSQL (`ALTER USER ... PASSWORD`) | `DATABASE_URL` v `backend/.env` |
| `API_KEY` backendu | vygenerovat nový | `backend/.env` + `VITE_BACKEND_API_KEY` v `.env.local` (současně, pak restart backendu a rebuild frontendu) |
| MCP klíče (`MCP_API_KEY`, `MCP_WRITE_KEY`, `MCP_ADMIN_KEY`) | vygenerovat nové | `backend/.env`, restart backendu; nový write klíč znovu zadat Muse na zabezpečené stránce connectoru |
| Google Sheets apiKey / Apps Script webhook URL | Google Cloud Console / Apps Script (nový deployment) | nastavení exportu v GUI |
| Telegram bot token / Discord webhook | BotFather / nastavení Discord kanálu | nastavení alertů v GUI |
| SMTP heslo | u poskytovatele e-mailu | nastavení e-mailu v GUI |
| Proxy URL s heslem (`SCRAPER_PROXY_URLS`) | u poskytovatele proxy | `backend/.env` / nastavení |
| Gemini API klíč (pokud byl použitý) | Google AI Studio | lokální env frontendu |

Ověření po rotaci: `GET /health` odpovídá, GUI se připojí (žádné 401),
MCP health přes Muse je zelený, testovací alert dorazí. Staré hodnoty
pak zneplatni u zdroje (smazat token/webhook, změnit heslo podruhé už
není potřeba — zneplatnění staré hodnoty je právě ta změna).

## 2. Přidání CI workflow

GitHub integrace Muse nemá oprávnění zapisovat soubory do
`.github/workflows/`, proto workflow musí do repa přidat Cowley
z notebooku. Hotový soubor je připravený v Muse workspace
(`inzerty-muse-plan/ci.yml`); jeho obsah je:

```yaml
name: CI
on:
  push:
    branches: [main]
  pull_request:
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
          cache-dependency-path: |
            package-lock.json
            backend/package-lock.json
      - name: Frontend závislosti
        run: npm ci
      - name: Backend závislosti
        run: npm ci --prefix backend
      - name: Typecheck backend
        run: npm run typecheck --prefix backend
      - name: Typecheck frontend
        run: npm run typecheck
      - name: Testy backend
        run: npm test --prefix backend
      - name: Testy frontend
        run: npm test
      - name: Build frontend
        run: npm run build
```

Postup na notebooku v klonu repa:

```bash
git pull
mkdir -p .github/workflows
# uložit obsah výše jako .github/workflows/ci.yml
git add .github/workflows/ci.yml
git commit -m "ci: GitHub Actions (typecheck, testy, build)"
git push
```

Pak na GitHubu v záložce **Actions** ověř, že první běh CI doběhl
zeleně (typecheck + testy + build frontendu i backendu).

## 3. Provozní poznámky

- **MOCK_SCRAPE**: `MOCK_SCRAPE=1` v `backend/.env` přepne scraping do
  testovacího režimu (vznikají inzeráty `mock.local` místo skutečného
  Bazoše). Slouží jen testům a vývoji; při `NODE_ENV=production` se
  ignoruje, aby se v ostrém běhu nedal zapnout omylem.
- **Zprávy na Bazoši** se odesílají vždy ručně. Aplikace umí připravit
  návrh zprávy (šablony / AI generování) a evidovat konverzaci, ale
  sama na Bazoš nic neposílá — Bazoš nemá API pro zprávy.

## 4. Automatizace (crony) — návrh limitů k potvrzení

V backendu žádný scheduler není a záložka Automation/Nastavení v GUI poctivě
říká, že automatické přepínače nejsou implementované. Automatizace by běžela
jako plánované úlohy na straně Muse (cron), které volají MCP nástroje.
**Nic z toho není zapnuté** — zapne se až po tvém potvrzení limitů níže
(stačí odpovědět „potvrzuji“ / upravit čísla).

| Úloha | Návrh času | Co dělá | Limity |
|---|---|---|---|
| Ranní digest | denně ~7:30 | scrape CZ (inkrementální) → compare → souhrn TOP shod do chatu | 1 běh/den; žádná externí odeslání; při selhání jobu jen hlásit chybu, neopakovat automaticky |
| Alert TOP shod | po každém compare (v rámci digestu, ne samostatně častěji) | `inzerty_alerts_notify` jen pro shody nad prahy | zisk ≥ 1 500 Kč a skóre ≥ 70 (výchozí prahy alertů); max 1 dávka alertů na compare; jen na nakonfigurované kanály (bod 5) |
| Follow-up sweep | denně ~8:00 | seznam po splatnosti follow-upů + návrh snooze/claim/complete | jen návrh do chatu; změny až po tvém schválení dávky; nic se nemaže |

Bezpečnostní meze pro všechny tři: scrape nikdy častěji než 1×/den bez
výslovného pokynu, žádný plný rescan automaticky, žádné odesílání zpráv na
Bazoš (to je vždy ruční), destruktivní nástroje se v automatizaci nepoužívají.
K potvrzení: časy, prahy zisku/skóre a jestli má digest běžet i o víkendu.

## 5. Alerty (Telegram / Discord / e-mail) — zadání tokenů a test

Alerty jsou implementované, ale nejsou nakonfigurované (vypnuté, prázdné
tokeny). Tokeny zadávej **jen lokálně v GUI** (panel alertů u výsledků /
nastavení e-mailu v Automation → Email), nikdy do chatu ani gitu. Uloží se
na backend a zpět se vrací jen maskované.

1. **Telegram**: v BotFather vytvoř bota (`/newbot`), token zkopíruj do pole
   Telegram bot token. Chat ID zjistíš tak, že botovi napíšeš zprávu a
   otevřeš `https://api.telegram.org/bot<TOKEN>/getUpdates` v prohlížeči —
   číslo `chat.id` vlož do pole Telegram chat ID. (URL s tokenem nikam
   neposílej a po použití ji zavři.)
2. **Discord**: v nastavení kanálu → Integrace → Webhooky vytvoř webhook a
   jeho URL vlož do pole Discord webhook.
3. **E-mail**: buď webhook URL (Apps Script / jiný endpoint přijímající POST
   s předmětem a textem), nebo SMTP v Automation → Email (host, port,
   uživatel, heslo aplikace — ne hlavní heslo účtu, pokud poskytovatel umí
   hesla aplikací).
4. Nastav prahy (výchozí min. zisk 1 500 Kč, min. skóre 70), zapni alerty
   (`enabled`) a ulož. `autoSendAfterCompare` nech vypnuté, dokud test
   neprojde.
5. Klikni **🧪 Test**. Úspěch = testovací zpráva dorazí na každý
   nakonfigurovaný kanál; backend vrací výsledek per kanál a při selhání
   všech kanálů poctivou chybu 502. Zkontroluj i spam/složku doručené pošty.
6. Teprve po úspěšném testu případně zapni `autoSendAfterCompare`.

## 6. Ollama generativní model pro AI zprávy

Dnešní model `all-minilm:22m` umí jen embeddingy (matching), generovat text
neumí — AI zprávy proto vrací šablony označené `source: "fallback"`.
**Důležité omezení kódu:** aplikace používá jeden model (`OLLAMA_MODEL`) pro
embeddingy i generování. Přepnutí na generativní model tedy změní i
embeddingy: uložené vektory z `all-minilm` (384 dimenzí) se s novými
nesmí míchat (cosine se počítá přes kratší délku a výsledek by byl nesmysl).
Po přepnutí je nutné nechat embeddingy přepočítat pro všechny inzeráty a
počítat s tím, že práh podobnosti 85 byl kalibrovaný na `all-minilm`.

Doporučení pro notebook (8 GiB RAM, bez dedikované GPU, málo místa na disku;
velikosti podle Ollama library, prosinec 2026):

| Model | Stažení | Poznámka |
|---|---|---|
| `qwen2.5:1.5b` | ~1,0 GB | nejlehčí rozumná volba; v RAM ~1,2 GB; čeština použitelná na krátké zprávy |
| `qwen2.5:3b` | ~1,9 GB | lepší kvalita textu; v RAM ~2,5–3 GB, na CPU pomalejší |
| `llama3.2:3b` | ~2,0 GB | alternativa; v RAM ~2,6 GB |

Před stažením zkontroluj volné místo (`df -h ~`) — model + přepočet
embeddingů + zálohy; nech aspoň ~5 GB rezervu. Postup po tvém rozhodnutí:

```bash
ollama pull qwen2.5:1.5b        # nebo qwen2.5:3b
ollama list                     # ověř, že model je stažený
```

Pak v `backend/.env` nastav `OLLAMA_MODEL=qwen2.5:1.5b` (nebo v GUI
Nastavení, které úryvek do `.env` vygeneruje) a restartuj backend.
Ověření: v GUI nech vygenerovat zprávu k některé shodě (nebo přes Muse
`inzerty_message_generate`) — výsledek musí mít `source: "ai"`, ne
`"fallback"`. Následně spusť compare a zkontroluj, že shody dávají smysl
(případně se vrať k `all-minilm:22m` a přepočítej embeddingy zpět).
Rozhodnutí, jestli kvalita zpráv stojí za riziko pro matching, je na tobě —
bezpečnější varianta je zůstat u `all-minilm` a šablon, dokud aplikace
neumí dva modely zvlášť.

## 7. Bazoš SK — jeden ověřovací scrape (po schválení)

Scraper `bazos_sk` existuje, ale nikdy neběžel naostro. **Známé riziko:**
ceny ze slovenského Bazoše jsou v EUR a ukládají se jako holé číslo bez
přepočtu na Kč — matching SK nabídky proti CZ poptávce by proto počítal
nesmyslný zisk. Do implementace přepočtu měn SK data nepoužívej pro
porovnání s CZ.

Postup jednoho ověřovacího běhu (jen po tvém výslovném schválení scrape):

1. V GUI v Nastavení scrapingu zapni jen platformu Bazoš SK (CZ vypni), jednu značku,
   inkrementální režim (ne plný rescan).
2. Spusť scrape a sleduj logy/joby; po doběhnutí zkontroluj počty
   nabídek/poptávek a chybovost.
3. V seznamu inzerátů (filtr zdroj `bazos_sk`) ověř vzorek ručně proti
   mobil.bazos.sk: titulek, URL, lokalita, obrázek a hlavně **cena** —
   odpovídá číslo v DB částce v EUR na webu?
4. Zkontroluj klasifikaci nabídka/poptávka a příslušenství na vzorku.
5. Compare zatím nespouštěj (nebo jen s vědomím, že zisk SK×CZ je bez
   přepočtu měn neplatný). Výsledek ověření pošli Muse k zapsání; rozhodnutí
   o přepočtu EUR→Kč a dalším používání SK je na tobě.

## 8. Obchody naostro — scénář s jednou reálnou shodou

Pipeline, kalendář, konverzace i šablony jsou implementované, ale nikdy
neprošly celým cyklem na reálných datech. Scénář pro ověření s jednou
shodou (vyber si ji sám, ideálně nízké fraud riziko):

1. **Kontakt**: u shody zkontroluj fraud analýzu, vygeneruj návrh zprávy
   (šablona/AI), zprávu odešli **ručně na Bazoši** a eviduj ji v konverzaci;
   stav obchodu přepni na `contacted`.
2. **Vyjednávání**: odpověď protistrany vlož do konverzace, nech spočítat
   protinabídku (Automation → Vyjednávání / detail obchodu), stav
   `negotiating`. Sleduj, že limity (min. zisk) sedí.
3. **Schůzka**: v Kalendáři naplánuj schůzku přes návrh místa/času, ověř
   iCal export a připomínku do GUI; stav `meeting_scheduled`.
4. **Uzavření**: po předání vyplň feedback schůzky (hodnocení), stav se má
   přepnout na `completed` (při nízkém hodnocení `stalled`) a naplánovat
   follow-up.
5. **Kontrola**: analytika a denní report mají obchod započítat; follow-up
   se objeví v seznamu. Cokoli nesedí, pošli Muse k opravě — data se
   nemažou, případný testovací obchod lze označit jako vyřešený.

## 9. Práh matchingu — analýza pro rozhodnutí (práh zatím neměnit)

Aktuální pravidla (kód `matching.service.ts`): stejná značka a kategorie,
modelová shoda v titulcích, cena poptávky vyšší než nabídky a nejvýš
1,6× nabídky, a při AI režimu cosine podobnost embeddingů ≥ 85 (keyword
režim: překryv tokenů ≥ 30). Poslední ověřená živá data (2026-12-22 po
plném rescanu): 535 nabídek × 122 poptávek, 4 aktivní shody (+3 zastaralé).
Při přípravě tohoto návodu byl notebook nedostupný, takže čerstvé čtení
přes MCP neproběhlo a čísla níže jsou odhad z posledního stavu, ne měření.

Poctivá metoda odhadu: kolik shod by nižší práh přinesl, nejde spočítat
bez embeddingů jednotlivých inzerátů (MCP je nevrací) — cosine rozdělení
párů těsně pod 85 není zvenčí vidět. Co říct lze:

- Cenová a modelová brána vyřadí naprostou většinu z ~65 tisíc kombinací;
  práh 85 rozhoduje jen o párech, které už prošly všemi ostatními branami.
- 4 aktivní shody při 122 poptávkách znamená, že většina poptávek nemá
  protějšek splňující všechny brány současně; snížení prahu na 80 by
  přidalo řádově jednotky shod, ne desítky — a s nimi i šum (podobné, ale
  jiné modely/varianty), který pak musíš ručně třídit.
- Dvě ze čtyř aktivních shod z prvního běhu stály na podezřelém inzerátu —
  víc shod automaticky neznamená víc obchodů; fraud kontrola zůstává nutná.

Doporučení: práh 85 zatím neměnit. Pokud chceš víc shod, bezpečný pokus je
jednorázový compare s prahem 80 (vyžaduje úpravu kódu/parametru a tvé
schválení), ruční projití nových shod a teprve pak rozhodnutí, jestli
nižší práh nechat. Přesné počty pro rozhodnutí umí Muse spočítat, až bude
notebook dostupný: čtecími nástroji stáhne inzeráty a shody a odhadne
dopad z titulkových/cenových bran; cosine část zůstane odhad, dokud
backend neumí „what-if“ porovnání bez zápisu.

## 10. PostgreSQL — rozhodnutí zůstává na tobě

PostgreSQL režim je experimentální (viz README): bez integračních testů a
živého ověření, data se ze SQLite nemigrují, zálohy SQLite v PG režimu
nevznikají. Výchozí SQLite se nemění. Pokud bys PG chtěl vyzkoušet, postup
a rizika jsou v README (sekce Konfigurace → PostgreSQL); před přepnutím
zálohuj `backend/inzerty.db` a počítej s návratem přes `DB_CLIENT=sqlite`.
