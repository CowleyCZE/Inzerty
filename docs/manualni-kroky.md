# Manuální kroky pro Cowleyho — stav a rozhodnutí

Stav k 2026-12-25: **všechny manuální body jsou uzavřené nebo rozhodnuté
kromě bodu 8 (první reálný obchod)** a ověřovací platby Bazoše 1 Kč, která
blokuje první odeslání zprávy protistraně. Tento dokument je záznam stavu a
rozhodnutí, ne otevřený TODO seznam. GitHub `main` i notebook běží na
commitu `7f9ce39`; testy backend 238/238, frontend 40/40.

## 1. Rotace tajemství — HOTOVO (2026-12-22)

Všechny klíče (`API_KEY`, `MCP_API_KEY`, `MCP_WRITE_KEY`, `MCP_ADMIN_KEY`)
byly rotované, nový write klíč zadaný Muse na zabezpečené stránce a zálohy
se starými klíči smazané. Nepoužívané položky (`DATABASE_URL`,
`ENABLE_PGVECTOR`, proxy/Gemini klíče, prázdné Sheets/alert tokeny) byly
ověřené a odstraněné. Zásady pro příště: nové hodnoty jen lokálně na
notebooku (`backend/.env`, `.env.local`), nikdy do chatu ani GitHubu;
dlouhé náhodné klíče generovat lokálně (`openssl rand -hex 32`).

## 2. CI workflow — HOTOVO

`.github/workflows/ci.yml` je v mainu (commit `c5e0cdd`) a CI běží
(typecheck, testy, build frontendu i backendu).

## 3. Provozní poznámky

- GUI je na `http://localhost:5173`, backend na `127.0.0.1:3001`; služba
  `inzerty-backend` startuje sama po zapnutí notebooku, ručně
  `systemctl --user restart inzerty-backend`. Muse se k Inzerty dostane
  jen přes MCP (`/mcp` přes Tailscale Serve), když notebook běží.
- Zprávy protistranám: aplikace ani MCP na Bazoš nic neodesílají (Bazoš
  nemá API); zprávy odesílá Muse přes prohlížeč. Bazoš od 2026 vyžaduje
  pro odeslání zprávy i zobrazení telefonního čísla telefonní ověření a
  ověřovací platbu 1 Kč platnou 1 rok — telefonní ověření proběhlo
  2026-12-25, platba zatím blokuje první odeslání.
- Pravidla šablon (audit 2026-12-25, bod 8): zprávy pravdivě přiznávají
  postavení — prodávajícímu koupi za účelem dalšího prodeje, kupujícímu,
  že telefon zatím nemáme u sebe a můžeme ho zajistit od jiného
  prodávajícího; netvrdí se vlastnictví, stav, fotky ani doklady bez
  ověření a předání je vždy pouze zasláním na dobírku, osobní předání se
  nenabízí. Uživatelské šablony uložené v DB je potřeba podle toho
  zkontrolovat v GUI/MCP.
- Scrapování: výchozí limit 100 inzerátů na značku+typ; checkpoint
  nezahazuje nové inzeráty z téhož dne a checkpoint URL scrape neukončuje
  (commity `8897342`, `7f9ce39`).
- Noční dávka 2026-12-24 (tržní cena, kalkulačka zisku, digest, auto
  follow-up +2 dny, čerstvost shod, historie cen, duplicity) jede přes
  REST/MCP; GUI zapojení zatím není hotové.

## 4. Automatizace — ZAPNUTÁ (limity potvrzené 2026-12-22, i o víkendu)

- Ranní digest kolem 7:30: health, kontrola jobů, jeden inkrementální
  scrape jen Bazoš CZ (max 1× denně, nikdy plný rescan), porovnání,
  souhrn a TOP shody do chatu; alert jen při zisku ≥ 1 500 Kč a skóre
  ≥ 70. Souhrn chodí i bez nových shod; při selhání se chyba nahlásí a
  běh se automaticky neopakuje.
- Follow-up sweep kolem 8:00: jen návrh (položky po splatnosti a na
  dnešek), žádné změny bez schválení Cowleyho.
- Notebook musí ráno běžet, jinak se scrape ten den neprovede.
- Další scraping nad tento rámec nikdy bez výslovného souhlasu Cowleyho
  s frekvencí; výslovný pokyn na scrape navíc rámec přebíjí pro ten běh.

## 5. Alerty — ROZHODNUTO: TOP shody jen do chatu

Telegram/Discord/webhook se nenastavují. Gmail SMTP je nastavené
(`smtp.gmail.com:587`, heslo aplikace) a testovací e-mail byl odeslán
2026-12-22; e-mailové notifikace aplikace jsou dostupné přes
`inzerty_email_send`.

## 6. Ollama generativní model — ROZHODNUTO: neinstalovat

Zůstává embedding-only model `all-minilm:22m`; jeden `OLLAMA_MODEL` slouží
embeddingům i generování, takže přepnutí na generativní model by rozbilo
srovnatelnost embeddingů a kalibraci prahu. Návrhy zpráv píše Muse v chatu,
vestavěný generátor vrací šablonový fallback označený `source: "fallback"`.

## 7. Bazoš SK — HOTOVO (ověřovací scrape 2026-12-22)

Přepočet cen z EUR na Kč je implementovaný (kurz 24,49, přepsatelný přes
`EUR_CZK_RATE` v `backend/.env`; text ceny zůstává v EUR, `price_value` je
vždy v Kč) a ověřovací scrape SK proběhl. Automatizace scrapuje jen CZ;
zahrnutí SK do automatizace nebylo schválené. Kurz občas aktualizovat
podle ČNB.

## 8. Obchody naostro — OTEVŘENO (první reálný obchod)

Scénář s jednou reálnou shodou vybranou Cowleym:

1. Fraud analýza shody a ověření inzerátů (aktivnost, stav, doklad).
2. Návrh zprávy podle znění inzerátu (píše Muse, pravidla z bodu 3),
   odeslání přes prohlížeč — čeká na ověřovací platbu Bazoše 1 Kč.
3. Evidence konverzace, stav obchodu `contacted` (automaticky založí
   follow-up +2 dny), vyjednávání.
4. Zaslání na dobírku (osobní předání se nenabízí), kontrola telefonu po
   převzetí, uzavření obchodu a kontrola analytiky.

Nic neplatit předem; podezřelé nabídky (např. iPhone Duo 50 000 Kč) před
kontaktem ručně ověřit.

## 9. Práh matchingu — ROZHODNUTO: 85 zůstává

Práh podobnosti 85 se nemění (rozhodnutí 2026-12-22). Případný pokus
s nižším prahem jen po schválení Cowleym.

## 10. PostgreSQL — PROVEDENO: režim odstraněn

Podporovaná databáze je jen SQLite (`backend/inzerty.db`, volitelně
`SQLITE_PATH`). PostgreSQL režim byl odstraněn v auditu 2026-12-25
(bod 9); zbytkové `DB_CLIENT`/`DATABASE_URL` v `backend/.env` se
ignorují s jednorázovým varováním a lze je smazat.
