import { describe, it, expect } from 'vitest';
import { generateFallbackMessage } from './ai.service.js';

const match = {
  offer: { title: 'Samsung Galaxy S26 Ultra', price: '19 500 Kč' },
  demand: { title: 'Koupím S26 Ultra', price: '20 000 Kč' },
};

describe('generateFallbackMessage', () => {
  it('prodávajícímu přizná koupi za účelem dalšího prodeje', () => {
    const text = generateFallbackMessage({ match, side: 'seller', channel: 'bazos' });
    expect(text).toContain('stále aktivní');
    expect(text).toContain('dalšího prodeje');
    expect(text).toContain('kondici baterie');
    expect(text).toContain('dobírku');
    expect(text).not.toMatch(/pro sebe|osobní předání/i);
  });

  it('kupujícímu přizná, že telefon zatím nemá a zajistí ho od jiného prodávajícího', () => {
    const text = generateFallbackMessage({ match, side: 'buyer', channel: 'bazos' });
    expect(text).toContain('zatím nemám u sebe');
    expect(text).toContain('zajistit od jiného prodávajícího');
    expect(text).toContain('20 000 Kč');
    expect(text).toContain('dobírku');
    expect(text).not.toMatch(/Prodávám|vlastním|fotky|osobní předání/i);
  });
});
