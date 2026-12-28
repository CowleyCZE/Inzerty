# Rozhodnutí: draft PR #15 a #16 uzavřeny bez sloučení (INZ-01)

Záznam rozhodnutí z auditu 26. 12. 2026, ověřený znovu 27. 12. 2026 přes
GitHub API (čtení PR a komentářů). Doplňuje odůvodnění, které je zapsané
v komentářích obou PR a v popisu PR #18, ale dosud nebylo dohledatelné
přímo v repozitáři. Žádný z draftů se znovu neotevírá ani neslučuje.

## Stav ověřený 27. 12. 2026

| PR | Titulek | Větev | Stav |
| --- | --- | --- | --- |
| [#15](https://github.com/CowleyCZE/Inzerty/pull/15) | Opravy bezpečnosti a P1/P2 bodů z opravy-todo.md | `vibe/opravy-bezpecnost-627905` | closed 26. 12. 2026, draft, nesloučeno (15 commitů, 45 souborů) |
| [#16](https://github.com/CowleyCZE/Inzerty/pull/16) | Bezpečnost API, obnovené endpointy a opravy dle opravy-todo (body 1–14, 18–22, 25–28) | `vibe/bezpecnost-a-endpointy-09fd40` | closed 26. 12. 2026, draft, nesloučeno (20 commitů, 85 souborů) |

U obou PR je v komentáři z 26. 12. 2026 zapsané odůvodnění uzavření
(překonáno auditem 25. 12. 2026, PR #17). Kritérium INZ-01 „ani jeden
draft bez rozhodnutí“ je tím splněné; tento dokument rozhodnutí jen
přenáší do repozitáře, aby šlo dohledat i bez GitHubu.

## Co bylo převzato do main (jinou cestou)

- Audit 25. 12. 2026 (PR #17, sloučeno) přinesl ekvivalenty podstatných
  částí obou draftů: autentizaci API, CORS allowlist, `.env.example`,
  `.gitignore` pro lokální data, obnovené endpointy a CI
  (`.github/workflows/ci.yml`).
- Audit 26. 12. 2026 (PR #18, sloučeno) převzal to, co v main chybělo:
  kontrolu `robots.txt` a limiter dotazů na zdroj (INZ-02, SourceGuard)
  a úklid commitnutých `backend/scraped_data/*.json` (14 souborů;
  adresář je v `.gitignore` a v main už neexistuje).

## Co bylo zahozeno a proč

- Zbytek obou draftů se neslučuje: vycházejí ze staré báze, jsou
  v konfliktu s dnešním main a jejich podstatné části už main obsahuje
  v novější podobě. Sloučení by znamenalo znovu řešit překonané změny.
- Části počítající s PostgreSQL režimem jsou neplatné: režim byl
  z main odstraněn, databáze je jen SQLite (viz
  `docs/datovy-model-a-migrace.md`).
- Staré PostgreSQL heslo z historie a popisu PR #16: pokud databáze
  ještě existuje, rotace zůstává manuálním krokem vlastníka (hodnota
  se sem ani jinam nekopíruje). Stav rotace není z repozitáře ověřitelný.
- Větve `vibe/opravy-bezpecnost-627905` a `vibe/bezpecnost-a-endpointy-09fd40`
  na vzdáleném repozitáři 27. 12. 2026 stále existují. Jejich smazání je
  samostatné rozhodnutí vlastníka, není podmínkou INZ-01; do té doby
  slouží jako archiv původních návrhů a nesmí se z nich nic slučovat
  bez nového posouzení vůči aktuálnímu main.

## Ověření main

CI (`.github/workflows/ci.yml`) na push do main i na PR běží typecheck
a testy frontendu i backendu a build frontendu. Výsledek lokálního běhu
testů při přípravě tohoto záznamu je uvedený v popisu příslušného PR;
bez něj se zelený stav netvrdí.
