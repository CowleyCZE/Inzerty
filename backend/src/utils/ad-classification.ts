/**
 * Klasifikace inzerátů podle obsahu (ne podle vyhledávacího dotazu),
 * realistické ceny, detekce příslušenství, normalizace lokality
 * a modelová kompatibilita titulků.
 *
 * Vzniklo z auditu prvního živého scrape (2026-12-21): typ inzerátu se
 * odvozoval z dotazu, placeholder ceny (1 Kč, 111 111 Kč) vstupovaly do
 * porovnání, příslušenství se míchalo mezi telefony, lokalita byla slepená
 * s PSČ („Praha 6160 00“) a modelová kontrola propustila S23 ↔ S Ultra.
 */

export type AdType = 'nabidka' | 'poptavka';

/** Malá písmena + odstranění diakritiky pro porovnávání klíčových slov. */
export const normalizeAdText = (text: string): string =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

// Silné poptávkové signály (bez diakritiky). „koupim si“ je záměrně
// ošetřené zvlášť — typicky znamená „prodávám, koupím si nový“.
const DEMAND_PATTERNS: RegExp[] = [
  /\bkoupim\b(?!\s+si\b)/,
  /\bkoupime\b/,
  // Výkup/odkup je poptávka („Odkoupím značky Samsung a Xiaomi“,
  // „ODKOUPÍM BLOKOVANÉ SAMSUNGY“) — audit 2026-12-22.
  /\bodkoupim\b/,
  /\bodkoupime\b/,
  /\bvykoupim\b/,
  /\bvykoupime\b/,
  /\bvykupuji\b/,
  /\bvykupujeme\b/,
  /\bodkupuji\b/,
  /\bodkupujeme\b/,
  /\bvykup\b/,
  /\bodkup\b/,
  /\bhledam\b/,
  /\bshanim\b/,
  /\bpoptavam\b/,
  /\bpoptavka\b/,
  /\bchci koupit\b/,
  /\bchci kupit\b/,
  /\bzajem o koupi\b/,
  /\bmate na prodej\b/,
  /\bhledam ke koupi\b/,
  /\bvymenim\b/,
  /\bvymena\b/,
  /\bkoupim i\b/,
];

const OFFER_PATTERNS: RegExp[] = [
  /\bprodam\b/,
  /\bprodavam\b/,
  /\bnabizim\b/,
  /\bna prodej\b/,
  /\bk dispozici\b/,
  /\bskladem\b/,
  /\bihned k odberu\b/,
  /\bihned k prevzeti\b/,
  /\bprodano\b/,
];

const countMatches = (text: string, patterns: RegExp[]): number =>
  patterns.reduce((sum, re) => sum + (re.test(text) ? 1 : 0), 0);

/**
 * Určí typ inzerátu podle obsahu. Titulek má přednost před popisem;
 * vyhledávací dotaz (searchType) rozhoduje jen tehdy, když obsah
 * neobsahuje žádný signál — a i tehdy jen pro nabídky: inzerát nalezený
 * poptávkovým dotazem bez poptávkových signálů je nabídka, která se do
 * výsledků hledání dostala omylem (např. „Nokia 1662 Classic funkční“).
 */
export const classifyAdType = (
  title: string,
  description = '',
  searchType: AdType = 'nabidka',
): AdType => {
  const titleText = normalizeAdText(title);
  const descText = normalizeAdText(description);

  const titleDemand = countMatches(titleText, DEMAND_PATTERNS);
  const titleOffer = countMatches(titleText, OFFER_PATTERNS);

  if (titleDemand > 0 && titleOffer === 0) return 'poptavka';
  if (titleOffer > 0 && titleDemand === 0) return 'nabidka';
  if (titleDemand > 0 && titleOffer > 0) {
    // Obojí v titulku: rozhoduje pořadí — co je na začátku, je záměr.
    const demandIdx = Math.min(
      ...DEMAND_PATTERNS.map((re) => {
        const m = titleText.match(re);
        return m?.index ?? Number.POSITIVE_INFINITY;
      }),
    );
    const offerIdx = Math.min(
      ...OFFER_PATTERNS.map((re) => {
        const m = titleText.match(re);
        return m?.index ?? Number.POSITIVE_INFINITY;
      }),
    );
    return demandIdx < offerIdx ? 'poptavka' : 'nabidka';
  }

  // Titulek neutrální — podívat se do popisu, ale jen na silné signály.
  const descDemand = countMatches(descText, DEMAND_PATTERNS);
  const descOffer = countMatches(descText, OFFER_PATTERNS);
  if (descDemand > descOffer) return 'poptavka';
  if (descOffer > descDemand) return 'nabidka';

  // Žádný signál v obsahu. Nabídkový výpis = nabídka. Poptávkové hledání
  // bez signálů vrací hlavně nabídky, které klíčové slovo obsahují někde
  // v textu stránky — klasifikujeme jako nabídku.
  void searchType;
  return 'nabidka';
};

/**
 * Placeholder / nereálné ceny nesmí vstupovat do porovnání a výpočtu zisku:
 * symbolické ceny pod 100 Kč („1 Kč – ČTI POPISEK“) a opakované číslice
 * typu 111 111 / 999 999. Text ceny se zachovává, číselná hodnota je null.
 */
export const MIN_REALISTIC_PRICE = 100;

export const isPlaceholderPriceValue = (value: number | null | undefined): boolean => {
  if (value === null || value === undefined || Number.isNaN(value)) return true;
  if (value < MIN_REALISTIC_PRICE) return true;
  const digits = String(Math.trunc(value));
  // 11111, 111111, 999999, 222222 … (5+ stejných číslic)
  if (digits.length >= 5 && /^(\d)\1+$/.test(digits)) return true;
  // 123456 a podobné sekvence od 6 číslic
  if (digits.length >= 6 && (digits === '123456' || digits === '654321')) return true;
  return false;
};

/** Parsuje cenu z textu a vrátí ji jen tehdy, když je realistická. */
export const parseRealisticPrice = (
  price: string | number | null | undefined,
): number | null => {
  if (price === null || price === undefined || price === '') return null;
  const value =
    typeof price === 'number'
      ? price
      : parseFloat(String(price).replace(/[^0-9,-]+/g, '').replace(',', '.'));
  if (Number.isNaN(value) || isPlaceholderPriceValue(value)) return null;
  return value;
};

// Příslušenství / díly jako hlavní předmět inzerátu.
const ACCESSORY_HEAD_PATTERNS: RegExp[] = [
  /\btvrzene sklo\b/,
  /\bochranne sklo\b/,
  /\bochranna folie\b/,
  /\bfoli\w*/,
  /\bobal\w*/,
  /\bkryt(?!ka)\w*/,
  /\bpouzdr\w*/,
  /\bnabijeck\w*/,
  /\bnabijeci kabel\b/,
  /\bkabel\b/,
  /\bsluchatk\w*/,
  /\bremink\w*/,
  /\bkrabick\w*/,
  /\bkrabice od\b/,
  /\badapter\b/,
  /\bpowerbanka\b/,
  /\bstojanek\b/,
  /\bdrzak\b/,
  /\bzakladni deska\b/,
  /\bnahradni dil/,
  /\bna nahradni dily\b/,
  /\bsim (karta|tray|suplik)\b/,
  /\bairpods\b/,
  /\bearpods\b/,
];

// Slova značící, že předmětem je samotný telefon (stav, záruka, úložiště…).
const PHONE_SUBJECT_PATTERNS: RegExp[] = [
  /\d{2,4}\s*(gb|tb)\b/,
  /\bzaruka\b/,
  /\bfunkcni\b/,
  /\btop stav\b/,
  /\bpekny stav\b/,
  /\bnerozbalen/,
  /\bzanovni\b/,
  /\bbaterie \d+\s*%/,
];

/**
 * Je hlavním předmětem inzerátu příslušenství/díl, ne telefon?
 * „Tvrzené sklo pro Xiaomi“ ano; „Oppo Find X9 Pro + nabíječka“ ne;
 * „Samsung S22 Ultra gumové obaly“ ano (model je jen kompatibilita);
 * „Realme C53 – nový displej, funkční“ ne (vyměněný displej telefonu).
 */
export const isAccessoryTitle = (title: string): boolean => {
  const text = normalizeAdText(title);
  if (!text) return false;

  let accessoryIdx = Number.POSITIVE_INFINITY;
  for (const re of ACCESSORY_HEAD_PATTERNS) {
    const m = text.match(re);
    if (m?.index !== undefined) accessoryIdx = Math.min(accessoryIdx, m.index);
  }
  // „displej“ jako díl: jen když je předmětem („iPhone displej 13-16“,
  // „displej na iPhone“), ne „nový/prasklé displej“ u telefonu.
  const displej = text.match(/\bdisplej\b/);
  if (displej?.index !== undefined && !/\b(novy|praskl\w*|vymenen\w*|funkcni)\b/.test(text)) {
    accessoryIdx = Math.min(accessoryIdx, displej.index);
  }
  // Samostatná baterie jako díl (ne „baterie 7500 mAh“ v popisu telefonu).
  const baterie = text.match(/\bbaterie\b(?!\s*\d+\s*(mah|%))/);
  if (baterie?.index !== undefined && !/\d{2,4}\s*(gb|tb)\b/.test(text)) {
    accessoryIdx = Math.min(accessoryIdx, baterie.index);
  }

  if (!Number.isFinite(accessoryIdx)) return false;

  // Příslušenství uvedené jako bonus („+ kryt“, „s pouzdrem“, „3 kryty, krabice“
  // až za modelem) z telefonu příslušenství nedělá.
  const beforeAccessory = text.slice(0, accessoryIdx);
  const hasPhoneSubject = PHONE_SUBJECT_PATTERNS.some((re) => re.test(text));
  const accessoryIsBonus = /(\+|\bs\b|\bvčetně\b|\bvcetne\b|,)\s*$/.test(beforeAccessory.trimEnd() + ' ') ||
    beforeAccessory.includes('+');

  if (accessoryIdx <= 25) {
    // Příslušenství na začátku titulku = hlavní předmět, i když dál
    // následuje model telefonu (kompatibilita).
    return true;
  }
  if (accessoryIsBonus && hasPhoneSubject) return false;
  if (hasPhoneSubject && !/\b(pro|na)\s+(telefon|mobil|samsung|iphone|apple|xiaomi|redmi|poco|galaxy)\b/.test(text.slice(accessoryIdx))) {
    // Telefon se stavem/zárukou/úložištěm a příslušenství až vzadu.
    return false;
  }
  return true;
};

/**
 * Normalizuje lokalitu slepenou s PSČ: „Praha 6160 00“ → „Praha 6, 160 00“,
 * „Česká Lípa471 25“ → „Česká Lípa, 471 25“, „Praha 10108 00“ → „Praha 10, 108 00“.
 * Už správné tvary („Praha 6, 160 00“, „Praha“) nechává beze změny.
 */
export const normalizeLocation = (location: string | null | undefined): string => {
  const raw = String(location || '').replace(/\s+/g, ' ').trim();
  if (!raw) return raw;
  // Koncové PSČ: běh číslic (3 = jen PSČ, 4–5 = číslo obvodu + PSČ) + mezera + 2 číslice.
  const m = raw.match(/^(.*?)(\d{3,5})\s(\d{2})$/);
  if (!m) return raw;
  const [, prefixRaw, digitRun, pscTail] = m as unknown as [string, string, string, string];
  const prefix = prefixRaw.replace(/[,\s]+$/, '').trim();
  if (!prefix) return raw;
  if (digitRun.length === 3) {
    // „Česká Lípa471 25“ i „Praha 160 00“ → přidat čárku před PSČ.
    return `${prefix}, ${digitRun} ${pscTail}`;
  }
  const district = digitRun.slice(0, digitRun.length - 3);
  const psc = digitRun.slice(-3);
  return `${prefix} ${district}, ${psc} ${pscTail}`;
};

// ── Modelová kompatibilita titulků ────────────────────────────────────────

export interface ModelSignature {
  family: 'iphone' | 'galaxy' | 'pixel';
  generation: string | null;
  suffix: string;
}

const normalizeSuffix = (suffix: string | undefined): string =>
  (suffix || '').toLowerCase().replace(/\s+/g, ' ').replace('plus', '+').trim();

/**
 * Vytáhne modelové podpisy z titulku, včetně alternativ („iPhone 17/18 Pro“
 * → dvě generace) a tvarů bez slova Galaxy („Samsung S23“, „S Ultra“).
 */
export const extractModelSignatures = (title: string): ModelSignature[] => {
  const text = normalizeAdText(title);
  const signatures: ModelSignature[] = [];

  // Varianty 16e / Air / SE jsou samostatné modely: „iPhone 16e“ se nesmí
  // spojit s poptávkou na „iPhone Air“ (audit 2026-12-22). Dřív regex
  // „16e“ ani „Air“ nerozpoznal a oba titulky vyšly jako holý iPhone.
  const iphone = text.match(/\biphone\s*(\d+)(e)?(?:\s*\/\s*(\d+)(e)?)?\s*(pro max|pro|plus|mini|duo|air)?\b/)
    || text.match(/\biphone\s+(air|duo|se|mini)\b/);
  if (iphone) {
    const isBareVariant = !/^\d+$/.test(iphone[1] || '');
    const suffix = normalizeSuffix(isBareVariant ? iphone[1] : (iphone[2] ? 'e' : iphone[5]));
    const gens = isBareVariant ? [] : [iphone[1], iphone[3]].filter(Boolean) as string[];
    if (gens.length === 0) {
      signatures.push({ family: 'iphone', generation: null, suffix });
    } else {
      for (const gen of gens) signatures.push({ family: 'iphone', generation: gen, suffix });
    }
  }

  // Galaxy / Samsung S|A|Z řada, i bez slova „galaxy“.
  const galaxy =
    text.match(/\b(?:galaxy|samsung)\s*(?:galaxy\s*)?([saz])\s*(\d+)?\s*(ultra|\+|plus|fe)?\b/) ||
    text.match(/\bs\s*(\d{2})\s*(ultra|\+|plus|fe)?\b/) ||
    text.match(/\bs\s+(ultra)\b/);
  if (galaxy) {
    if (galaxy[0].startsWith('s ') || /^s\d/.test(galaxy[0])) {
      // Bare „S23“ / „S Ultra“ tvary.
      const gen = /^\d+$/.test(galaxy[1] || '') ? galaxy[1]! : null;
      const suffix = normalizeSuffix(gen ? galaxy[2] : galaxy[1]);
      signatures.push({ family: 'galaxy', generation: gen, suffix });
    } else {
      signatures.push({
        family: 'galaxy',
        generation: galaxy[2] || null,
        suffix: normalizeSuffix(galaxy[3]),
      });
    }
  }

  const pixel = text.match(/\bpixel\s*(\d+)?\s*(pro|xl|a)?\b/);
  if (pixel && (pixel[1] || pixel[2])) {
    signatures.push({ family: 'pixel', generation: pixel[1] || null, suffix: normalizeSuffix(pixel[2]) });
  }

  return signatures;
};

const signaturesCompatible = (a: ModelSignature, b: ModelSignature): boolean => {
  if (a.family !== b.family) return false;
  if (a.generation && b.generation && a.generation !== b.generation) return false;
  // Různé varianty (S23 vs S Ultra, iPhone 17 vs 17 Pro) nejsou stejný model.
  if (a.suffix !== b.suffix) return false;
  // Jedna strana bez generace a druhá s generací: kompatibilní jen když
  // bezgenerační strana nese variantu (např. „S Ultra“), jinak nevíme.
  if ((!a.generation) !== (!b.generation)) {
    const noGen = a.generation ? b : a;
    return noGen.suffix !== '';
  }
  return true;
};

/**
 * Jsou titulky modelově kompatibilní? Pokud ani jeden titulek nenese
 * rozpoznatelný model, rozhodne další logika (embedding/keyword) → true.
 * Pokud model nese jen jeden, jde o různé telefony → false.
 */
export const titlesModelCompatible = (titleA: string, titleB: string): boolean => {
  const a = extractModelSignatures(titleA);
  const b = extractModelSignatures(titleB);
  if (a.length === 0 && b.length === 0) return true;
  if (a.length === 0 || b.length === 0) return false;
  return a.some((sa) => b.some((sb) => signaturesCompatible(sa, sb)));
};

/**
 * Podobnost se všude ukládá i čte na škále 0–100 (procenta).
 * Staré záznamy mohly nést hodnotu 0–1 (cosine/Jaccard bez přepočtu);
 * taková se při čtení přepočítá na procenta. Hodnoty mimo rozsah se oříznou.
 */
export const normalizeSimilarityScore = (value: number | null | undefined): number => {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v <= 1) return Math.round(v * 100);
  return Math.min(100, Math.round(v));
};

/** Přepočet podobnosti 0–1 na procenta 0–100 (jediná škála v celém systému). */
export const similarityToPercent = (value01: number): number =>
  normalizeSimilarityScore(Math.max(0, Math.min(1, value01)) || 0);
