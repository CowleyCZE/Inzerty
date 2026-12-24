/**
 * Cenové výpočty (dávka 2): tržní cena z nabídek v DB a kalkulačka
 * čistého zisku. Čisté čtení/výpočet, žádné vedlejší efekty.
 * Obsah inzerátů je nedůvěryhodný vstup — z titulku se odvozuje jen
 * modelový klíč, text se nikam nevrací ani neinterpretuje jako instrukce.
 */
import { queryAll } from '../utils/db-helpers.js';
import {
  classifyAdType,
  isAccessoryTitle,
  normalizeAdText,
  parseRealisticPrice,
} from '../utils/ad-classification.js';

/** Pod tímto počtem nabídek je vzorek označený jako malý (lowSample). */
export const MARKET_MIN_SAMPLE = 5;
/** Klasifikace ceny vůči mediánu: do ±10 % je to „průměr“. */
export const MARKET_AVERAGE_BAND_PERCENT = 10;

const round2 = (n: number): number => Math.round(n * 100) / 100;

const requireNonNegative = (value: unknown, field: string): number => {
  const n = typeof value === 'number' ? value : Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n) || n < 0) {
    throw new Error(`Parametr ${field} musí být nezáporné číslo.`);
  }
  return n;
};

const optionalNonNegative = (value: unknown, field: string): number | undefined =>
  value === undefined || value === null ? undefined : requireNonNegative(value, field);

/**
 * Modelový klíč z titulku nebo zadaného modelu — stejná logika pro obě
 * strany, takže porovnání je rovnost klíčů. Vychází z heuristik
 * v matching.service.ts (extractModelHeuristic: iPhone / Galaxy /
 * generický vzor) a z modelových podpisů v ad-classification.ts:
 * varianta (Pro/Max/Ultra/…) je součástí klíče, takže iPhone 13 se
 * nemíchá s iPhone 13 Pro. Úložiště (128GB, 1TB) se záměrně zahazuje —
 * všechny varianty úložiště se slučují do jednoho vzorku.
 * Vrací '' když se model nepodaří odvodit.
 */
export const deriveModelKey = (text: string): string => {
  // Normalizace jako v matchingu: malá písmena, bez diakritiky;
  // úložiště pryč, interpunkce na mezery („S23-Ultra“ → „s23 ultra“).
  const t = normalizeAdText(text)
    .replace(/\b\d{2,4}\s*(gb|tb)\b/g, ' ')
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return '';

  const iphone = t.match(/\biphone\s*(\d+)(e)?\s*(pro max|pro|max|plus|mini|air|duo)?\b/)
    || t.match(/\biphone\s+(air|se|duo|mini)\b/);
  if (iphone) {
    if (!/^\d+$/.test(iphone[1] || '')) return `iphone ${iphone[1]}`;
    const variant = iphone[2] ? 'e' : iphone[3];
    return `iphone ${iphone[1]}${variant ? (variant === 'e' ? 'e' : ` ${variant}`) : ''}`;
  }

  // Galaxy / Samsung S|A|Z řada i bez slova „galaxy“ („Samsung S23“, „S23 Ultra“).
  const galaxy = t.match(/\b(?:galaxy|samsung)\s*(?:galaxy\s*)?([saz])\s*(\d+[a-z]?)\s*(ultra|plus|fe|\+)?\b/)
    || t.match(/\b([saz])\s*(\d{2}[a-z]?)\s*(ultra|plus|fe|\+)?\b/);
  if (galaxy) {
    const variant = galaxy[3] === '+' ? 'plus' : galaxy[3];
    return `galaxy ${galaxy[1]}${galaxy[2]}${variant ? ` ${variant}` : ''}`;
  }

  const pixel = t.match(/\bpixel\s*(\d+)(a)?\s*(pro xl|pro|xl)?\b/);
  if (pixel) {
    return `pixel ${pixel[1]}${pixel[2] || ''}${pixel[3] ? ` ${pixel[3]}` : ''}`;
  }

  // Generický vzor jako v matchingu: slovo + číslo + případná varianta
  // („Redmi Note 13 Pro“ → „note 13 pro“ na obou stranách stejně).
  const generic = t.match(/\b([a-z]{2,})\s*(\d+[a-z]?)\s*(pro max|pro|max|plus|ultra|mini|lite|fe)?\b/);
  if (generic) {
    return `${generic[1]} ${generic[2]}${generic[3] ? ` ${generic[3]}` : ''}`;
  }
  return '';
};

/** Kvantil lineární interpolací (metoda „type 7“, výchozí v numpy/R). */
export const quantile = (sorted: number[], p: number): number | null => {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
};

export interface MarketPriceInput {
  brand: string;
  model?: string | undefined;
  price?: number | undefined;
}

export interface MarketPriceResult {
  brand: string;
  model: string | null;
  /** Odvozený modelový klíč, podle kterého se filtrovalo (null bez modelu). */
  modelKey: string | null;
  currency: 'CZK';
  count: number;
  /** true = méně než MARKET_MIN_SAMPLE nabídek, statistiky ber s rezervou. */
  lowSample: boolean;
  min: number | null;
  q1: number | null;
  median: number | null;
  q3: number | null;
  max: number | null;
  /** Jen když byla zadaná price a existuje medián; jinak null. */
  comparison: {
    price: number;
    deviationPercent: number;
    classification: 'pod' | 'průměr' | 'nad';
  } | null;
  note: string;
}

/**
 * Tržní cena z nabídek v DB (ad_type='nabidka', price_value IS NOT NULL,
 * ceny v Kč — SK nabídky jsou při ukládání přepočtené kurzem).
 * Stejně jako matching se vyřazují příslušenství, inzeráty, jejichž obsah
 * je ve skutečnosti poptávka, a placeholder ceny (1 Kč, 111 111 Kč),
 * jinak by medián zkazily. Značka se porovnává bez ohledu na velikost
 * písmen; model volitelně přes deriveModelKey z titulku.
 */
export const getMarketPrice = async (input: MarketPriceInput): Promise<MarketPriceResult> => {
  const brand = String(input.brand ?? '').trim();
  if (!brand || brand.length > 100) {
    throw new Error('Parametr brand je povinný (max. 100 znaků).');
  }
  const model = input.model === undefined || input.model === null || String(input.model).trim() === ''
    ? null
    : String(input.model).trim();
  if (model && model.length > 100) {
    throw new Error('Parametr model smí mít max. 100 znaků.');
  }
  const price = optionalNonNegative(input.price, 'price');
  const modelKey = model ? deriveModelKey(model) : null;
  if (model && !modelKey) {
    throw new Error(`Z modelu „${model}“ se nepodařilo odvodit modelový klíč; zadej konkrétnější model (např. „iPhone 13 Pro“).`);
  }

  const rows = await queryAll<{ title: string; price_value: number }>(
    `SELECT title, price_value FROM ads
      WHERE ad_type = 'nabidka' AND price_value IS NOT NULL AND LOWER(brand) = LOWER(?)`,
    [brand],
    `SELECT title, price_value FROM ads
      WHERE ad_type = 'nabidka' AND price_value IS NOT NULL AND LOWER(brand) = LOWER($1)`,
    [brand],
  );

  const prices: number[] = [];
  for (const row of rows) {
    const title = String(row.title || '');
    if (classifyAdType(title, '', 'nabidka') !== 'nabidka') continue;
    if (isAccessoryTitle(title)) continue;
    const value = parseRealisticPrice(row.price_value);
    if (value === null) continue;
    if (modelKey && deriveModelKey(title) !== modelKey) continue;
    prices.push(value);
  }
  prices.sort((a, b) => a - b);

  const median = quantile(prices, 0.5);
  const count = prices.length;
  let comparison: MarketPriceResult['comparison'] = null;
  if (price !== undefined && median !== null && median > 0) {
    const deviationPercent = round2(((price - median) / median) * 100);
    comparison = {
      price,
      deviationPercent,
      classification: deviationPercent < -MARKET_AVERAGE_BAND_PERCENT
        ? 'pod'
        : deviationPercent > MARKET_AVERAGE_BAND_PERCENT
          ? 'nad'
          : 'průměr',
    };
  }

  return {
    brand,
    model,
    modelKey,
    currency: 'CZK',
    count,
    lowSample: count < MARKET_MIN_SAMPLE,
    min: count ? round2(prices[0]!) : null,
    q1: median === null ? null : round2(quantile(prices, 0.25)!),
    median: median === null ? null : round2(median),
    q3: median === null ? null : round2(quantile(prices, 0.75)!),
    max: count ? round2(prices[count - 1]!) : null,
    comparison,
    note: count === 0
      ? 'V DB nejsou žádné odpovídající nabídky; statistiky nejsou k dispozici.'
      : `Vzorek: nabídky značky${model ? ' a modelu' : ''} z DB bez příslušenství a placeholder cen; úložiště se nerozlišuje.${count < MARKET_MIN_SAMPLE ? ` Pozor: malý vzorek (méně než ${MARKET_MIN_SAMPLE}), medián i kvartily jsou orientační.` : ''}`,
  };
};

export interface ProfitInput {
  buyPrice: number;
  sellPrice: number;
  shippingToMe?: number | undefined;
  shippingToBuyer?: number | undefined;
  codFee?: number | undefined;
  otherCosts?: number | undefined;
}

/** Výchozí odhady nákladů (Kč), když je volající nezadá. */
export const PROFIT_DEFAULTS = {
  shippingToMe: 99,
  shippingToBuyer: 99,
  codFee: 49,
  otherCosts: 0,
} as const;

export interface ProfitResult {
  currency: 'CZK';
  buyPrice: number;
  sellPrice: number;
  /** sellPrice − buyPrice, před náklady. */
  grossProfit: number;
  costs: {
    shippingToMe: number;
    shippingToBuyer: number;
    codFee: number;
    otherCosts: number;
    total: number;
  };
  /** grossProfit − costs.total; záporná hodnota se neořezává na 0. */
  netProfit: number;
  /** Čistá marže z prodejní ceny: netProfit / sellPrice × 100 (null při sellPrice=0). */
  marginPercent: number | null;
  /** Položky dosazené výchozí hodnotou — odhady, ne zadaná data. */
  assumptions: Array<{ field: string; value: number; note: string }>;
  note: string;
}

/**
 * Kalkulačka čistého zisku, položkově.
 * Rozdíl proti expectedNetProfit v matchingu: ten počítá paušálně
 * max(0, spread − 400) — rezerva 400 Kč na vše a záporný výsledek
 * ořezává na 0. Tady se sčítají skutečné/zadané náklady (výchozí odhady
 * 99+99+49 = 247 Kč) a ztráta se vrací jako záporné číslo.
 */
export const calculateProfit = (input: ProfitInput): ProfitResult => {
  const buyPrice = requireNonNegative(input.buyPrice, 'buyPrice');
  const sellPrice = requireNonNegative(input.sellPrice, 'sellPrice');

  const assumptions: ProfitResult['assumptions'] = [];
  const cost = (field: keyof typeof PROFIT_DEFAULTS): number => {
    const given = optionalNonNegative(input[field], field);
    if (given !== undefined) return given;
    const value = PROFIT_DEFAULTS[field];
    // otherCosts=0 není odhad nákladů, jen „nic dalšího“ — do assumptions nepatří.
    if (field !== 'otherCosts') {
      assumptions.push({ field, value, note: 'odhad – výchozí hodnota, nebyla zadána' });
    }
    return value;
  };

  const shippingToMe = cost('shippingToMe');
  const shippingToBuyer = cost('shippingToBuyer');
  const codFee = cost('codFee');
  const otherCosts = cost('otherCosts');
  const total = shippingToMe + shippingToBuyer + codFee + otherCosts;
  const grossProfit = sellPrice - buyPrice;
  const netProfit = grossProfit - total;

  return {
    currency: 'CZK',
    buyPrice: round2(buyPrice),
    sellPrice: round2(sellPrice),
    grossProfit: round2(grossProfit),
    costs: {
      shippingToMe: round2(shippingToMe),
      shippingToBuyer: round2(shippingToBuyer),
      codFee: round2(codFee),
      otherCosts: round2(otherCosts),
      total: round2(total),
    },
    netProfit: round2(netProfit),
    marginPercent: sellPrice > 0 ? round2((netProfit / sellPrice) * 100) : null,
    assumptions,
    note: 'Marže je čistý zisk / prodejní cena. expectedNetProfit v matchingu používá paušální rezervu 400 Kč a ořezává na 0; tato kalkulačka počítá položkově a ztrátu neořezává.',
  };
};
