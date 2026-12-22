# Český Inzertní Scraper UI (Bazoš Arbitráž)

Webová aplikace pro **scrapování, ukládání a porovnávání inzerátů** mobilních telefonů (nabídka vs. poptávka) z Bazoš.cz. Cíl je najít **arbitrážní příležitosti** (koupit levněji, prodat dráž) a rovnou ukázat potenciální zisk.

---

## 📋 Funkce aplikace

### ✅ Akční fronta (Kanban) + metadata

- **Status pipeline**: `Nové` → `Prověřit` → `Kontaktováno` → `Vyjednávání` → `Uzavřeno`
- **Priority**: `Nízká`, `Střední`, `Vysoká`, `Kritická`
- **Poznámky** ke každému zápasu
- **Follow-up reminder** s nastavením data a stavu
- **Due diligence checklist** (IMEI, baterie, displej, příslušenství, záruka)
- **One-click šablony zpráv** pro prodávající i kupující
- **Export do CSV**
- **Denní report** stavu (nové/kontaktováno/uzavřeno)
- **Alerty** na TOP příležitosti (Telegram, Email, Discord)

### ✅ Autonomní AI Vyjednávání

- Heuristika (regex, ne AI) analyzuje sentiment obdržených zpráv a extrahuje nabídky.
- Generování protinávrhů podle limitů zisku a historie vyjednávání. Automatické
  vyjednávání je ve výchozím stavu vypnuté a zprávy na Bazoši se odesílají ručně.

### ✅ Fraud Detection & Bezpečnost

- Heuristické skórování rizika podvodu (cena, podezřelá slova, konverzace, reputace).
- Kritické riziko automaticky přidá prodejce na Watchlist.

### ✅ Plánovač schůzek a Kalendář

- Šablonové návrhy míst k předání podle města (Google Places není připojené, vyžaduje API klíč).
- Ručně odesílané připomínky do GUI (WebSocket) a přímý iCal export plánovaných událostí.
  Automatický scheduler upomínek zatím není implementovaný.

### ✅ Inkrementální scraping

- Scraper automaticky ukládá checkpointy (`brand + ad_type`)
- Při dalším běhu stahuje jen nové inzeráty
- Umí se zastavit na posledním známém URL a/nebo datu
- Omezuje zbytečné requesty při častém spouštění

### ✅ Spolehlivější scraping

- Rotace `User-Agent` headers
- Náhodné zpoždění mezi požadavky
- Retry logika + exponenciální backoff + jitter pro chyby (`429/5xx/408` a síťové chyby)
- Proxy rotace **není implementovaná** — `SCRAPER_PROXY_URLS` v nastavení jen
  generuje úryvek do `.env`, scraper proměnnou nečte.

### ✅ Porovnání inzerátů (AI / bez AI)

- **Lokální keyword režim** – základní textové porovnání
- **AI režim** – využívá Ollama embeddingy (výchozí model `all-minilm:22m`) pro porovnání
- **Auto režim** – automaticky se přepíná podle dostupnosti Ollama

### ✅ Arbitrážní skóre

- Backend počítá `arbitrageScore = demandPrice - offerPrice`
- Frontend umí filtrovat minimální zisk
- Řazení výsledků podle výnosnosti

### ⚠️ PostgreSQL + pgvector (experimentální)

- **Výchozí a podporovaný režim:** SQLite (bezstarostné spuštění bez konfigurace)
- **Experimentálně:** PostgreSQL (`DB_CLIENT=postgres` + `DATABASE_URL`), volitelně
  pgvector pro výpočty podobnosti přímo v databázi. Režim nemá integrační testy
  ani živé ověření — viz varování v sekci Konfigurace.

---

## 💻 Technologie

| Vrstva | Stack |
|--------|-------|
| **Frontend** | React 19, TypeScript, Vite |
| **Backend** | Node.js, Express, Axios, Cheerio |
| **Databáze** | SQLite (default), PostgreSQL (experimentální) |
| **AI** | Ollama (výchozí `all-minilm:22m`, jen embeddingy) |
| **Jazyk** | TypeScript (97.9%) |

---

## 🚀 Instalace

### Krok 1: Instalace Node.js

Ujistěte se, že máte nainstalovaný **Node.js LTS** (min. verze 18):

```bash
# Ověřte verze
node -v
npm -v
```

### Krok 2: Klonování repositáře a instalace závislostí

```bash
# Klonujte projekt
git clone https://github.com/CowleyCZE/Inzerty.git
cd Inzerty

# Instalace frontend závislostí (root adresář)
npm install

# Instalace backend závislostí
cd backend
npm install
cd ..
```

---

## ▶️ Spuštění aplikace

### Backend server

```bash
cd backend
npm start
# Server běží na http://localhost:3001
```

### Frontend (v novém terminálu)

```bash
# V rootu projektu
npm run dev
# Aplikace běží na http://localhost:5173

```

- Backend API: `http://localhost:3001`
- Frontend UI: `http://localhost:5173`

### Spuštění testů

Aplikace obsahuje automatizované testy pro backend i frontend.

```bash
# Frontend testy (z rootu projektu)
npm test

# Backend testy
npm test --prefix backend

# Typecheck a build
npm run typecheck && npm run typecheck --prefix backend
npm run build
```

---

## ⏹️ Zastavení aplikace

### Rychlé zastavení všech služeb

```bash
# Pomocí shell skriptu (z rootu projektu)
./stop.sh

# Nebo pomocí aliasu (po přidání do .bashrc)
inzerty-stop
```

Skript automaticky zastaví:

- ✅ Frontend (Vite dev server, port 5173)

- ✅ Backend (Node.js server, port 3001)
- ✅ Ollama (AI server, port 11434)

### Ruční zastavení

```bash
# Zastavení frontendu (Ctrl+C v terminálu kde běží)
# nebo nalezení a zabití procesu
lsof -ti:5173 | xargs kill -9

# Zastavení backendu
lsof -ti:3001 | xargs kill -9

# Zastavení Ollama
ollama serve # (Ctrl+C v terminálu)
# nebo
lsof -ti:11434 | xargs kill -9
```

---

## ⚙️ Konfigurace

Všechny nastavení se provádějí přes **environment proměnné** v souboru `.env` v `backend/` adresáři.

### 1️⃣ Výchozí konfigurace (SQLite - bez nastavení)

```bash
# Není potřeba nic nastavovat!
# Aplikace automaticky použije SQLite databázi: backend/inzerty.db
```

### 2️⃣ PostgreSQL (experimentální, nedoporučeno pro ostrý provoz)

> [!WARNING]
> PostgreSQL režim je **experimentální**: kód existuje, ale nemá integrační
> testy proti živé databázi a nebyl živě ověřený. Výchozí a podporovaná je
> SQLite. Přepnutí znamená prázdnou novou databázi — data se ze SQLite
> automaticky nemigrují, zálohy SQLite (`backend/backups/`) v PG režimu
> nevznikají a některé dotazy můžou selhat na rozdílech dialektů. Rozhodnutí
> o přechodu je na provozovateli; před přepnutím si zálohujte SQLite soubor
> a počítejte s návratem přes `DB_CLIENT=sqlite`.

Pokud přesto chcete vyzkoušet PostgreSQL místo SQLite:

#### Instalace PostgreSQL (Linux/macOS)

**macOS (Homebrew):**

```bash
brew install postgresql
brew services start postgresql
```

**Ubuntu/Debian:**

```bash
# Instalace postgreSQL (verze 16 odpovídá Ubuntu 24.04)
sudo apt-get install postgresql postgresql-contrib postgresql-16-pgvector
sudo systemctl start postgresql
```

**Windows:**

- Stáhněte z [postgresql.org](https://www.postgresql.org/download/windows/)
- Spusťte instalátor

#### Vytvoření databáze a uživatele

Nejjednodušší způsob je použít utilitu `psql` (interactive terminal).

```bash
# Přihlášení jako superuživatel postgres (Linux)
sudo -u postgres psql

# NEBO přihlášení pod vaším uživatelem (pokud máte práva)
psql -U postgres

# V PostgreSQL terminálu (postupně zadejte příkazy):
CREATE DATABASE inzerty;
CREATE USER inzerty_user WITH PASSWORD 'tvoje_heslo';
GRANT ALL PRIVILEGES ON DATABASE inzerty TO inzerty_user;

# Pokud používáte novější PostgreSQL (15+), je potřeba povolit schéma pro uživatele:
\c inzerty
GRANT ALL ON SCHEMA public TO inzerty_user;

# Ukončení psql
\q
```

> [!TIP]
> Tabulky se vytvoří automaticky při prvním spuštění backendu díky funkci `initDb()`. Není potřeba manuálně spouštět SQL skripty.

#### Konfigurace v .env

Vytvořte nebo upravte soubor `backend/.env`:

```bash
# Databáze (experimentální režim, viz varování výše)
DB_CLIENT=postgres
DATABASE_URL="postgresql://inzerty_user:tvoje_hesla@localhost:5432/inzerty"

```

pgvector se detekuje automaticky podle nainstalované extension `vector`
v databázi; proměnná `ENABLE_PGVECTOR` se v kódu nečte.

#### Instalace pgvector (pokročilé)

Extension `vector` musí být povolena v konkrétní databázi.

```bash
# Pokud jste stále v psql, přepněte se do databáze 'inzerty':
\c inzerty

# Pokud jste v shellu (terminálu), připojte se přímo k databáze:
# psql -U postgres -d inzerty

# Následně spusťte SQL příkaz pro aktivaci:
CREATE EXTENSION IF NOT EXISTS vector;

# Ověření:
SELECT * FROM pg_extension WHERE extname = 'vector';
```

---

### 3️⃣ Ollama - AI porovnání inzerátů

Pokud chcete používat AI pro inteligentní porovnání inzerátů:

#### Instalace Ollama

**macOS / Windows / Linux:**

- Stáhněte z [ollama.ai](https://ollama.ai)
- Spusťte instalátor

#### Spuštění Ollama s modelem

```bash
# Ollama by měla být spuštěna na pozadí
# Stáhněte a spusťte model
ollama pull all-minilm:22m
ollama serve
# Běží na http://localhost:11434
```

#### Konfigurace v .en

```bash
# V backend/.env
OLLAMA_URL="http://localhost:11434"
OLLAMA_MODEL="all-minilm:22m"

# Volitelně: režim porovnání
# MODE=ai        # Pouze AI porovnání
# MODE=keyword   # Pouze keyword porovnání
# MODE=auto      # Automaticky přepíná (default)
```

#### Ověření, že Ollama funguje

```bash
curl http://localhost:11434/api/tags
# Měl by vrátit seznam dostupných modelů
```

---

### 4️⃣ Proxy pool pro scraper (neimplementováno)

Proxy rotace zatím **není implementovaná**: nastavení v GUI umí vygenerovat
úryvek `SCRAPER_PROXY_URLS=...` do `.env`, ale scraper tuhle proměnnou nečte
a všechny požadavky jdou přímo. Nepoužívejte ji jako funkční ochranu proti
rate limitům; ohleduplná frekvence scrapingu je na provozovateli.

---

## 📝 Příklad .env souboru

Vytvořte soubor `backend/.env` s následujícím obsahem:

```bash
# ===== DATABASE =====
# SQLite (default)
# DB_CLIENT=sqlite
# DATABASE_URL=./inzerty.db

# PostgreSQL (experimentální — výchozí je SQLite, viz varování výše)
# DB_CLIENT=postgres
# DATABASE_URL="postgresql://inzerty_user:tvoje_hesla@localhost:5432/inzerty"

# ===== OLLAMA (AI) =====
OLLAMA_URL="http://localhost:11434"
OLLAMA_MODEL="all-minilm:22m"
# MODE=auto  # auto, ai, keyword

# ===== PROXY (volitelné) =====
# SCRAPER_PROXY_URLS="http://proxy1:8080,http://proxy2:8080"

# ===== SERVER =====
NODE_ENV=development
PORT=3001
```

---

## 🔧 Řešení problémů

### Backend se nespustí

```bash
# Ověřte, že Node.js je nainstalován
node -v

# Smazat node_modules a reinstalovat
rm -rf node_modules package-lock.json
npm install
```

### PostgreSQL nejedná

```bash
# Ověřte, zda PostgreSQL běží
sudo systemctl status postgresql

# Otestujte připojení
psql -U postgres -d inzerty
```

### Ollama se nespojuje

```bash
# Ověřte, zda Ollama běží
curl http://localhost:11434/api/tags

# Restartujte Ollama
ollama serve
```

##### Proxy nefungují

Proxy rotace není implementovaná (viz výše) — `SCRAPER_PROXY_URLS` scraper
nečte, takže nastavení proxy nemá žádný účinek.

---

## 📌 Poznámky

⚠️ **Důležité:** Scrapování cizích webů provádějte ohleduplně:

- Respektujte `robots.txt` a terms of service
- Používejte rozumnou frekvenci (nespamujte server)
- Zvažte dopad na provoz cílového webu
- Mějte vypnuté proxy během vývoje pro ladění

---

## 📞 Podpora

Máte problém? Otevřete [Issue](https://github.com/CowleyCZE/Inzerty/issues) na GitHubu.
# Webhook test


---

## 🔐 Bezpečnost a provoz (fáze 0–1, 2026-12-21)

- Backend naslouchá na `127.0.0.1` (přepis `HOST`), API vyžaduje hlavičku `x-api-key`, pokud je nastaven `API_KEY` (v produkci bez klíče vrací 503). `GET /health` je veřejný a nevrací data.
- Frontend: `VITE_BACKEND_API_KEY` musí odpovídat `API_KEY`; adresa přes `VITE_API_URL` / `VITE_WS_URL`. Viz `.env.example` a `backend/.env.example`.
- Tajemství (tokeny, webhooky, SMTP heslo) se z API vrací jen maskovaná a neukládají se do `localStorage`; zdrojem pravdy je backend.
- Dlouhé operace běží jako joby: `POST /jobs/scrape|compare|automation|recalculate`, stav `GET /jobs/:id`, zrušení `POST /jobs/:id/cancel`, události `GET /events?after=<id>`. Zápisy se auditují (bez tajemství).
- Alerty (Telegram/Discord/e-mail webhook), Sheets webhook a SMTP e-mail skutečně odesílají a při chybě vrací poctivou chybu. Přímé Google Sheets API bez OAuth účtu vrací 501; použijte Apps Script webhook.
- Mazání DB/logů vyžaduje tělo `{"confirm":"SMAZAT"}`; před mazáním SQLite vzniká záloha v `backend/backups/`.
- CI (GitHub Actions) zatím v repu není — hotový workflow čeká na ruční přidání
  (`.github/workflows/ci.yml`): `npm ci`, typecheck, testy a build frontendu i backendu.
  Návod: `docs/manualni-kroky.md` (tamtéž rotace tajemství z historie repa).
- `MOCK_SCRAPE=1` je jen testovací režim scrapingu (inzeráty `mock.local`);
  při `NODE_ENV=production` se ignoruje.
- Zprávy na Bazoši se odesílají vždy ručně — aplikace připraví návrh zprávy
  a eviduje konverzaci, sama na Bazoš nic neposílá (žádné API).
- Známá omezení: zrušení jobu je kooperativní (mezi kroky, ne uprostřed HTTP požadavku scraperu); embedding-only Ollama model (`all-minilm:22m`) neumí generovat text — AI zprávy pak vrací označený `source: "fallback"`. PostgreSQL režim je experimentální (bez integračních testů a živého ověření), proxy rotace a automatický scheduler nejsou implementované. Historické plány v `dokumentace/`, `todo.md` a `opravy-todo.md` neodpovídají aktuálnímu kódu — aktuální je README a `docs/`.

---

## 🤖 MCP server pro AI agenty (fáze 2+3, R/W/X/D nástroje)

Backend vystavuje MCP endpoint `POST /mcp` (Streamable HTTP, stateless) se 112
nástroji `inzerty_*`: R čtení (60), W zápis (42), X externí dopad (6, rate
limity), D destruktivní (4, dvoufázově přes confirm_token, před mazáním
záloha). Zápisy podporují `idempotency_key`, dlouhé operace běží jako joby.
Katalog: `docs/mcp-tools.md`. Propojení s Muse přes Tailscale:
`docs/muse-propojeni.md`.

Zapnutí: v `backend/.env` nastavte dlouhé náhodné klíče `MCP_API_KEY` (scope
read), `MCP_WRITE_KEY` (R+W+X) a `MCP_ADMIN_KEY` (vše) a restartujte backend.
Bez klíčů vrací `/mcp` v produkci 503, mimo produkci jen čtení. Endpoint je určený
jen pro lokální síť (loopback / `MCP_ALLOWED_HOSTS`), cizí Origin se odmítá.

```bash
# initialize
curl -s http://127.0.0.1:3001/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'Authorization: Bearer <MCP_API_KEY>' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
# tools/list a tools/call obdobně (method: tools/list, resp. tools/call
# s params {name: "inzerty_health", arguments: {}})
```
