/**
 * Přepočet cen na koruny. Bazoš SK uvádí ceny v eurech; do databáze
 * se ukládá původní text ceny, ale price_value (ze kterého matching
 * počítá zisk) musí být vždy v Kč, jinak by SK×CZ shody počítaly
 * nesmyslný zisk. Kurz lze přepsat proměnnou EUR_CZK_RATE v backend/.env.
 */

import { parseRealisticPrice } from './ad-classification.js';

/** Kurz ČNB 21. 12. 2026 (1 EUR = 24,49 Kč); aktualizuj přes EUR_CZK_RATE. */
export const DEFAULT_EUR_CZK_RATE = 24.49;

export const eurCzkRate = (): number => {
  const raw = Number(process.env.EUR_CZK_RATE);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_EUR_CZK_RATE;
};

/** Je cena v eurech? Rozhoduje zdroj (bazos_sk) nebo značka €/EUR v textu. */
export const isEurPrice = (price: string, source?: string): boolean =>
  source === 'bazos_sk' || /€|\bEUR\b/i.test(String(price || ''));

/**
 * Číselná cena v Kč pro price_value, nebo null pro placeholder/chybějící
 * cenu. Placeholder se posuzuje před přepočtem (1 € i 111 111 € jsou zástupné
 * ceny, ne reálné), výsledek se zaokrouhluje na celé koruny.
 */
export const priceValueCzk = (
  price: string | number | null | undefined,
  source?: string,
): number | null => {
  const eur = source === 'bazos_sk' || (typeof price === 'string' && isEurPrice(price, source));
  if (!eur) return parseRealisticPrice(price);
  // U EUR se placeholder posuzuje až po přepočtu: 50 € je reálná cena
  // telefonu, i když je pod korunovým minimem 100. Opakované číslice
  // (111 111 €) jsou zástupná cena v obou měnách.
  const raw =
    typeof price === 'number'
      ? price
      : parseFloat(String(price ?? '').replace(/[^0-9,-]+/g, '').replace(',', '.'));
  if (Number.isNaN(raw) || raw <= 0) return null;
  const digits = String(Math.trunc(raw));
  if (digits.length >= 5 && /^(\d)\1+$/.test(digits)) return null;
  const converted = Math.round(raw * eurCzkRate());
  return converted < 100 ? null : converted;
};
