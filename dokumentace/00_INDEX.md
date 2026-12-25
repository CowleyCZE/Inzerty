# 🗂️ Index dokumentace - Inzerty AI Automatizace

> [!WARNING]
> **Historický dokument (označeno 2026-12-22).** Popisuje dřívější plán/stav
> a nemusí odpovídat aktuálnímu kódu — tvrzení o hotových funkcích tu nejsou
> ověřená. Aktuální stav: `../README.md` a `../docs/` (MCP nástroje:
> `../docs/mcp-tools.md`, manuální kroky: `../docs/manualni-kroky.md`).

> **Aktuální stav k 2026-12-25** (main i notebook `7f9ce39`): katalog 117
> MCP nástrojů (R65/W42/X6/D4, write scope 113); noční dávka 2026-12-24
> (`2eb648c`: tržní cena, kalkulačka zisku, digest, auto follow-up +2 dny,
> čerstvost shod, historie cen, duplicity — zatím REST/MCP bez GUI);
> šablony bez prostředníka a bez osobního předání (`b0b5d08`), zprávy
> odesílá Muse přes prohlížeč (blokuje ověřovací platba Bazoše 1 Kč);
> limit scrapování 100/značka+typ a opravený checkpoint; testy backend
> 238/238, frontend 40/40; automatizace digest ~7:30 + sweep ~8:00;
> SK přepočet EUR→Kč 24,49; práh 85, SQLite, `all-minilm:22m`; manuální
> body uzavřené kromě prvního reálného obchodu. Aktuální dokumentace:
> `../README.md` a `../docs/`. Text níže je historický přehled z 2026-03-12.

**Projekt**: Český Inzertní Scraper UI  
**Status**: ⚠️ Historický plán; skutečný stav viz README (sekce Bezpečnost a provoz) — tvrzení o 100 % neodpovídalo kódu  
**Počet dokumentů**: 22 souborů .md (historický seznam níže uvádí 19)  
**Počet funkcí**: 33

---

## 📁 Seznam všech dokumentů

### Hlavní dokumenty

| Číslo | Název souboru | Popis | Stran |
|-------|---------------|-------|-------|
| 00 | `Hlavni_Plan_AI_Automatizace.md` | Původní plán všech 6 oblastí | 760 řádků |
| 17 | `Kompletni_Prehled_Funkci.md` | Seznam všech 33 funkcí | 350 řádků |
| README | `README.md` | Tento soubor - přehled | - |

### Fáze 1-4 (Základní automatizace)

| Číslo | Název souboru | Oblast | Funkcí | Stran |
|-------|---------------|--------|--------|-------|
| 01 | `Faze_1_AI_Message_Generator.md` | AI zprávy | 4 | 200+ |
| 02 | `Faze_2_Auto_FollowUp.md` | Auto follow-up | 4 | 250+ |
| 03 | `Faze_3_Fraud_Detection.md` | Fraud detection | 5 | 220+ |
| 04 | `Faze_4_UI_Automation.md` | UI komponenty | 3 | 180+ |

### Fáze 5-9 (Pokročilé funkce)

| Číslo | Název souboru | Oblast | Funkcí | Stran |
|-------|---------------|--------|--------|-------|
| 05 | `Faze_5_Priority_Thresholds.md` | Priority | 4 | 120+ |
| 06 | `Faze_6_Kapacita_Presnost.md` | Kapacita | 4 | 150+ |
| 07 | `Faze_7_DB_Integrace_ML.md` | DB & ML | 4 | 140+ |
| 08 | `Faze_8_Prahy_Google_Places.md` | Google API | 4 | 130+ |
| 09 | `Faze_9_Feedback_PDF_Verifikace.md` | Feedback | 4 | 160+ |

### Specifické oblasti

| Číslo | Název souboru | Oblast | Stran |
|-------|---------------|--------|-------|
| 10 | `AI_Score_Priority.md` | AI Priority detail | 180+ |
| 11 | `Auto_Vyjednavani_Cast1.md` | Vyjednávání 1/2 | 120+ |
| 12 | `Auto_Vyjednavani_Cast2.md` | Vyjednávání 2/2 | 180+ |
| 13 | `Sledovani_Stavu_Obchodu.md` | State tracking | 150+ |
| 14 | `Detekce_Podvodu.md` | Fraud detail | 160+ |
| 15 | `Planovani_Schuzek.md` | Meeting scheduler | 140+ |
| 16 | `Castecne_Implementovane.md` | Částečné funkce | 200+ |

---

## 🔍 Rychlé vyhledávání

### Podle tématu

#### AI & Machine Learning
- `01_Faze_1_AI_Message_Generator.md` - AI generování zpráv
- `10_AI_Score_Priority.md` - AI scoring priorit
- `07_Faze_7_DB_Integrace_ML.md` - ML modely

#### Fraud Detection
- `03_Faze_3_Fraud_Detection.md` - Základy fraud detection
- `14_Detekce_Podvodu.md` - Detailní dokumentace
- `05_Faze_5_Priority_Thresholds.md` - Prahové hodnoty

#### Negotiation & Deals
- `11_Auto_Vyjednavani_Cast1.md` - Auto negotiation část 1
- `12_Auto_Vyjednavani_Cast2.md` - Auto negotiation část 2
- `13_Sledovani_Stavu_Obchodu.md` - Sledování stavu

#### Meetings & Communication
- `15_Planovani_Schuzek.md` - Plánování schůzek
- `02_Faze_2_Auto_FollowUp.md` - Auto follow-upy
- `09_Faze_9_Feedback_PDF_Verifikace.md` - Feedback po schůzkách

#### UI & User Experience
- `04_Faze_4_UI_Automation.md` - UI automatizace
- `06_Faze_6_Kapacita_Presnost.md` - Kapacita & přesnost
- `08_Faze_8_Prahy_Google_Places.md` - Google Places integrace

---

## 📊 Statistiky dokumentace

| Metrika | Hodnota |
|---------|---------|
| Celkový počet dokumentů | 19 |
| Celkový počet řádků | ~4000+ |
| Průměrný počet stran na dokument | ~210 |
| Největší dokument | `00_Hlavni_Plan_AI_Automatizace.md` (760 řádků) |
| Nejmenší dokument | `05_Faze_5_Priority_Thresholds.md` (120+ řádků) |

---

## 🎯 Doporučené pořadí čtení

### Pro nové vývojáře
1. `README.md` - Tento přehled
2. `17_Kompletni_Prehled_Funkci.md` - Seznam všech funkcí
3. `00_Hlavni_Plan_AI_Automatizace.md` - Původní plán
4. Příslušná fáze (01-09) podle potřeby

### Pro hledání konkrétní informace
1. Použijte tento index pro nalezení správného dokumentu
2. Otevřete příslušný dokument
3. V dokumentu hledejte podle obsahu

---

## 📞 Kontakt

Pro dotazy k dokumentaci kontaktujte vývojový tým.

---

*Poslední aktualizace: 2026-03-12*  
*Autor: Autonomní Lead Fullstack Developer*  
*Status: historický dokument, neověřeno*
