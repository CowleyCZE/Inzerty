import { describe, it, expect, afterEach } from 'vitest';
import { priceValueCzk, isEurPrice, DEFAULT_EUR_CZK_RATE } from './currency.js';

describe('priceValueCzk', () => {
  afterEach(() => { delete process.env.EUR_CZK_RATE; });

  it('CZ cenu nechá beze změny', () => {
    expect(priceValueCzk('12 990 Kč', 'bazos_cz')).toBe(12990);
  });

  it('SK cenu v eurech přepočítá kurzem na koruny', () => {
    expect(priceValueCzk('500 €', 'bazos_sk')).toBe(Math.round(500 * DEFAULT_EUR_CZK_RATE));
    expect(priceValueCzk('500', 'bazos_sk')).toBe(Math.round(500 * DEFAULT_EUR_CZK_RATE));
  });

  it('značka € rozhoduje i bez zdroje', () => {
    expect(isEurPrice('299 €')).toBe(true);
    expect(priceValueCzk('299 €')).toBe(Math.round(299 * DEFAULT_EUR_CZK_RATE));
  });

  it('placeholder ceny vrací null před i po přepočtu', () => {
    expect(priceValueCzk('1 €', 'bazos_sk')).toBeNull();
    expect(priceValueCzk('111 111 €', 'bazos_sk')).toBeNull();
    expect(priceValueCzk('', 'bazos_sk')).toBeNull();
    // 50 € je reálná cena, i když je pod korunovým minimem 100
    expect(priceValueCzk('50 €', 'bazos_sk')).toBe(Math.round(50 * DEFAULT_EUR_CZK_RATE));
  });

  it('kurz lze přepsat proměnnou EUR_CZK_RATE', () => {
    process.env.EUR_CZK_RATE = '25';
    expect(priceValueCzk('100 €', 'bazos_sk')).toBe(2500);
  });
});
