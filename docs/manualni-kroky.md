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
