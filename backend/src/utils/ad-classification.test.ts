import { describe, it, expect } from 'vitest';
import {
  classifyAdType,
  parseRealisticPrice,
  isPlaceholderPriceValue,
  isAccessoryTitle,
  normalizeLocation,
  titlesModelCompatible,
  normalizeSimilarityScore,
  similarityToPercent,
} from './ad-classification.js';

describe('classifyAdType (audit 2026-12-21)', () => {
  it('nabídka nalezená poptávkovým dotazem bez poptávkových signálů je nabídka', () => {
    expect(classifyAdType('Nokia 1662 Classic funkční', 'Plně funkční, baterie drží', 'poptavka')).toBe('nabidka');
    expect(classifyAdType('Samsung S26 Ultra 512', 'Záruka, top stav', 'poptavka')).toBe('nabidka');
    expect(classifyAdType('NOKIA 6230 poslední 3 kusy', '', 'poptavka')).toBe('nabidka');
  });

  it('poptávka v nabídkovém výpisu je poptávka', () => {
    expect(classifyAdType('Koupím Samsung Galaxy S25, S26 Ultra', '', 'nabidka')).toBe('poptavka');
    expect(classifyAdType('IPhone duo koupím', '', 'nabidka')).toBe('poptavka');
    expect(classifyAdType('shanim samsung galaxy s10 5g', '', 'nabidka')).toBe('poptavka');
    expect(classifyAdType('Hledám iPhone 13', '', 'nabidka')).toBe('poptavka');
    expect(classifyAdType('Výměna 14 pro', '', 'poptavka')).toBe('poptavka');
  });

  it('„prodám, koupím si nový“ zůstává nabídka', () => {
    expect(classifyAdType('Prodám iPhone 13', 'Prodávám, protože si koupím nový model', 'nabidka')).toBe('nabidka');
    expect(classifyAdType('iPhone 13 128GB', 'Prodám, koupím si novější', 'poptavka')).toBe('nabidka');
  });

  it('výkup/odkup je poptávka (audit 2026-12-22)', () => {
    expect(classifyAdType('Odkoupím značky Samsung a Xiaomi', '', 'nabidka')).toBe('poptavka');
    expect(classifyAdType('ODKOUPÍM BLOKOVANÉ SAMSUNGY', '', 'nabidka')).toBe('poptavka');
    expect(classifyAdType('Vykoupím iPhone 13', '', 'nabidka')).toBe('poptavka');
    expect(classifyAdType('Vykupuji mobilní telefony', '', 'nabidka')).toBe('poptavka');
    expect(classifyAdType('odkupuji telefony vsech znacek', '', 'nabidka')).toBe('poptavka');
    expect(classifyAdType('Prodám iPhone 13, odkoupím zpět do týdne', '', 'nabidka')).toBe('nabidka');
  });

  it('neutrální titulek rozhodne popis', () => {
    expect(classifyAdType('iPhone 13 Pro', 'Koupím iPhone 13 Pro, nabídněte cenu', 'poptavka')).toBe('poptavka');
    expect(classifyAdType('iPhone 13 Pro', 'Prodám iPhone 13 Pro v top stavu', 'poptavka')).toBe('nabidka');
  });

  it('bez signálů je výchozí nabídka', () => {
    expect(classifyAdType('Samsung galaxy S26 ultra 512', '', 'nabidka')).toBe('nabidka');
    expect(classifyAdType('telefon', '', 'poptavka')).toBe('nabidka');
  });
});

describe('placeholder ceny', () => {
  it('symbolické a opakované ceny nejsou realistické', () => {
    expect(parseRealisticPrice('1 Kč')).toBeNull();
    expect(parseRealisticPrice('80 Kč')).toBeNull();
    expect(parseRealisticPrice('111 111 Kč')).toBeNull();
    expect(parseRealisticPrice('999999')).toBeNull();
    expect(parseRealisticPrice('Nabídněte')).toBeNull();
    expect(parseRealisticPrice('Dohodou')).toBeNull();
    expect(parseRealisticPrice('')).toBeNull();
    expect(isPlaceholderPriceValue(1)).toBe(true);
    expect(isPlaceholderPriceValue(111111)).toBe(true);
  });

  it('běžné ceny procházejí', () => {
    expect(parseRealisticPrice('5 200 Kč')).toBe(5200);
    expect(parseRealisticPrice('50 000 Kč')).toBe(50000);
    expect(parseRealisticPrice('399 Kč')).toBe(399);
    expect(parseRealisticPrice(18999)).toBe(18999);
  });
});

describe('isAccessoryTitle', () => {
  it('příslušenství jako hlavní předmět', () => {
    expect(isAccessoryTitle('Tvrzené sklo pro telefon Xiaomi RedMi 9T')).toBe(true);
    expect(isAccessoryTitle('Xiaomi nabíječka 120w')).toBe(true);
    expect(isAccessoryTitle('Samsung S 22 ultra outdor gumove obaly')).toBe(true);
    expect(isAccessoryTitle('KOUPÍM krabičku od Xiaomi 13 Pro')).toBe(true);
    expect(isAccessoryTitle('Iphone displej 13-16')).toBe(true);
    expect(isAccessoryTitle('Kovová krytka na zadní fotoaparát Xiaomi')).toBe(false); // krytka ≠ kryt, hraniční
    expect(isAccessoryTitle('Starší mobilní telefony - výprodej na náhradní díly')).toBe(true);
  });

  it('telefon s příslušenstvím jako bonusem není příslušenství', () => {
    expect(isAccessoryTitle('Oppo Find X9 Pro 512 GB + SuperVooc nabíječka')).toBe(false);
    expect(isAccessoryTitle('ASUS Zenfone 10 – 16 GB / 512 GB, černý, 3 kryty, krabice')).toBe(false);
    expect(isAccessoryTitle('Realme C53 – nový displej, funkční, odhlášený')).toBe(false);
    expect(isAccessoryTitle('Lenovo VIBE K5 Note – funkční, prasklé sklo, odhlášený')).toBe(false);
    expect(isAccessoryTitle('Prodám OPPO find X 9 Pro 16Gb/512 Gb baterie 7500mAh')).toBe(false);
    expect(isAccessoryTitle('iPhone 13 Pro 128GB')).toBe(false);
  });
});

describe('normalizeLocation', () => {
  it('rozlepí PSČ od města/obvodu', () => {
    expect(normalizeLocation('Praha 6160 00')).toBe('Praha 6, 160 00');
    expect(normalizeLocation('Praha 10108 00')).toBe('Praha 10, 108 00');
    expect(normalizeLocation('Česká Lípa471 25')).toBe('Česká Lípa, 471 25');
    expect(normalizeLocation('Benešov256 01')).toBe('Benešov, 256 01');
    expect(normalizeLocation('Karviná733 01')).toBe('Karviná, 733 01');
  });

  it('správné tvary nemění', () => {
    expect(normalizeLocation('Praha 6, 160 00')).toBe('Praha 6, 160 00');
    expect(normalizeLocation('Praha')).toBe('Praha');
    expect(normalizeLocation('')).toBe('');
  });
});

describe('titlesModelCompatible', () => {
  it('S23 se nespojí s poptávkou na S Ultra (audit)', () => {
    expect(titlesModelCompatible('Koupím samsung S ultra, v top stavu', 'Samsung Samsung S23 8/128GB - pěkný stav')).toBe(false);
    expect(titlesModelCompatible('Samsung galaxy s26 ultra (koupím)', 'Samsung Galaxy S26 Ultra 12GB/256GB Sky Blue')).toBe(true);
  });

  it('iPhone generace a varianta musí sedět', () => {
    expect(titlesModelCompatible('Koupím iPhone 17 Pro', 'Apple iPhone 17 256 gb (záruka)')).toBe(false);
    expect(titlesModelCompatible('Koupím 1718 pro', 'iPhone 17 Pro 256GB')).toBe(false); // bez slova iPhone v poptávce
    expect(titlesModelCompatible('Koupím iPhone 17/18 pro', 'iPhone 18 Pro 256GB')).toBe(true);
    expect(titlesModelCompatible('IPhone duo koupím', 'Iphone Duo 256 gb, white')).toBe(true);
    expect(titlesModelCompatible('Koupím iPhone 13 Pro', 'iPhone 13 Pro 128GB')).toBe(true);
    expect(titlesModelCompatible('Koupím iPhone 13', 'iPhone 14')).toBe(false);
  });

  it('bez rozpoznatelného modelu rozhodne další logika', () => {
    expect(titlesModelCompatible('Koupím telefon', 'Prodám mobil')).toBe(true);
    expect(titlesModelCompatible('Koupím iPhone 13', 'Prodám mobil')).toBe(false);
  });
});

describe('modelové varianty iPhone a škála podobnosti (audit 2026-12-22)', () => {
  it('iPhone 16e se nespojí s poptávkou na iPhone Air', () => {
    expect(titlesModelCompatible('KOUPÍM iPhone Air-ihned Brno a okolí', 'Apple iPhone 16e 128 GB [černý]')).toBe(false);
    expect(titlesModelCompatible('Koupím iPhone 16e', 'Apple iPhone 16e 128 GB')).toBe(true);
    expect(titlesModelCompatible('Koupím iPhone Air', 'Apple iPhone Air 256 GB')).toBe(true);
    expect(titlesModelCompatible('Koupím iPhone 16', 'Apple iPhone 16e 128 GB')).toBe(false);
    expect(titlesModelCompatible('Koupím iPhone 16 Pro Max', 'Apple iPhone 16 Pro 256 GB')).toBe(false);
    expect(titlesModelCompatible('Koupím iPhone 17/18 Pro', 'Apple iPhone 18 Pro 256 GB')).toBe(true);
  });

  it('similarity je vždy na škále 0–100', () => {
    expect(similarityToPercent(0.09)).toBe(9);
    expect(similarityToPercent(0.85)).toBe(85);
    expect(similarityToPercent(1)).toBe(100);
    expect(normalizeSimilarityScore(0.85)).toBe(85);
    expect(normalizeSimilarityScore(85)).toBe(85);
    expect(normalizeSimilarityScore(100)).toBe(100);
    expect(normalizeSimilarityScore(0)).toBe(0);
    expect(normalizeSimilarityScore(150)).toBe(100);
    expect(normalizeSimilarityScore(null)).toBe(0);
  });
});
