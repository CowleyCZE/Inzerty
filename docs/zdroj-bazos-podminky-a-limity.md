# Zdroj dat Bazoš: podmínky, limity a cache (INZ-02)

Stav ověřen 27. 12. 2026 z kódu `main` a z `docs/pravni-poznamka-preprodej.md`
(kontrola podmínek 25. 12. 2026). Nejde o právní poradenství.

## Co podmínky říkají (a co nevíme)
- Podmínky využívání (bazos.cz/podminky.php) zakazují mimo jiné inzerci
  zboží koupeného pouze za účelem dalšího prodeje, výkupy a zboží na
  objednávku; provozovatel může inzerát odstranit bez výzvy. Detail a
  důsledky pro přeprodej: `docs/pravni-poznamka-preprodej.md`.
- Sekci „Používání API“ se při auditu 25. 12. 2026 nepodařilo načíst:
  zákaz ani povolení automatizovaného čtení tedy **není potvrzeno**.
  Do potvrzení platí konzervativní režim níže; tvrzení třetích stran, že
  podmínky scrapery nezakazují, není doklad.
- `robots.txt` je technický signál provozovatele, ne právní povolení.
  Respektujeme ho vždy; jeho absence nic nepovoluje.

## Konzervativní režim dotazů (implementuje SourceGuard)
- Schválený rámec z `AGENTS.md`: ranní digest kolem 7:30, inkrementální
  scrape jen Bazoš CZ max 1× denně, limit 100 inzerátů na značku+typ.
  Změna frekvence/cílů jen s výslovným souhlasem vlastníka.
- Minimální interval mezi dotazy na stejný host: 2 000 ms
  (`SCRAPE_MIN_INTERVAL_MS`), serializovaně i při souběhu.
- Cache HTML odpovědí: TTL 15 min (`SCRAPE_CACHE_TTL_MS`, 0 = vypnuto).
  Opakované načtení v TTL nejde na síť; souběžné načtení téže URL sdílí
  jeden dotaz a chyba se necachuje. Cache je jen v paměti procesu.
- Guard je sdílený pro obě cesty scrapingu (hlavní
  `services/scraping.service.ts` i multi-platform `BaseScraper` přes
  `POST /scraping/multi`): jedna instance
  (`scrapers/shared-source-guard.ts`), jinak by oddělené fronty limit
  četnosti dohromady překročily.
- robots.txt se načítá max 1× za hodinu na host; zakázaná cesta se
  nenačítá. Při nedostupnosti robots.txt se pokračuje (fail-open)
  s varováním v logu – podmínky zdroje tím nezanikají.
- Při HTTP 429 se respektuje `Retry-After` v sekundách, případně jako
  HTTP datum (`parseRetryAfterMs` v `source-guard.ts`);
  po opakovaném 429 běh ukončit, ne zvyšovat četnost ani rotovat
  identity za účelem obejití limitu. Rotace User-Agentů v kódu nesmí
  sloužit k obcházení blokace – při blokaci scrape zastavit a nahlásit.
- Aplikace ani MCP na Bazoš nic neodesílají (žádné zprávy/inzeráty).

## Ověření
`backend/src/scrapers/source-guard.test.ts`: cache hit/miss po TTL,
interval při souběhu, nezávislost hostů, Disallow, přednost delšího
Allow, souběžná stejná URL (jeden dotaz), necachování chyby a parsování
`Retry-After`. Živý web se v testech nevolá.
