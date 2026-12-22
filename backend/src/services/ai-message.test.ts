import { describe, it, expect } from 'vitest';
import { generateFallbackMessage } from './ai.service.js';

const match = {
  offer: { title: 'Samsung Galaxy S26 Ultra', price: '19 500 Kč' },
  demand: { title: 'Koupím S26 Ultra', price: '20 000 Kč' },
};

describe('generateFallbackMessage', () => {
  it('prodávajícímu vystupuje jako kupující, ptá se na aktivnost a detaily', () => {
    const text = generateFallbackMessage({ match, side: 'seller', channel: 'bazos' });
    expect(text).toContain('stále aktivní');
    expect(text).toContain('kondici baterie');
    expect(text).toContain('dobírku');
    expect(text).not.toMatch(/prostředník|připraveného kupujícího|osobní předání/i);
  });

  it('kupujícímu vystupuje jako prodávající bez neověřených tvrzení', () => {
    const text = generateFallbackMessage({ match, side: 'buyer', channel: 'bazos' });
    expect(text).toContain('Prodávám Samsung Galaxy S26 Ultra');
    expect(text).toContain('dobírku');
    expect(text).not.toMatch(/prostředník|testované|osobní předání/i);
  });
});
