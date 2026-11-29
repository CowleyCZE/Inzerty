/**
 * Testy parsování cen a velikosti úložiště (bod 27 v opravy-todo.md).
 */

import { describe, it, expect } from 'vitest';
import { parsePrice, extractStorage } from './matching.service.js';

describe('parsePrice', () => {
  it.each([
    ['1500', 1500],
    ['1 500 Kč', 1500],
    ['1 500', 1500],
    ['1.500 Kč', 1500],
    ['1.500,-', 1500],
    ['1500,- Kč', 1500],
    ['1 500,50 Kč', 1500.5],
    ['1500,50', 1500.5],
    ['1,234,567', 1234567],
    ['1.234.567', 1234567],
    ['1.234.567,89', 1234567.89],
    ['1,234.56', 1234.56],
    ['Cena: 12 999 Kč', 12999],
    ['1500-2000 Kč', 1500],
    ['Dohodou', null],
    ['V textu', null],
    ['', null],
    ['Kč', null],
    ['0 Kč', 0],
  ])('%s → %s', (input, expected) => {
    expect(parsePrice(input)).toBe(expected);
  });
});

describe('extractStorage', () => {
  it.each([
    ['iPhone 13 Pro 128GB', 128],
    ['Prodám iPhone 256 GB', 256],
    ['RAM 8 GB, úložiště 512GB', 512],
    ['iPhone 15 512GB + kryt', 512],
    ['Koupím telefon 1TB', 1024],
    ['2 TB verze', 2048],
    ['64gb malý telefon', 64],
    ['Bez udání kapacity', null],
    ['4 GB RAM', null],
  ])('%s → %s', (input, expected) => {
    expect(extractStorage(input)).toBe(expected);
  });
});
