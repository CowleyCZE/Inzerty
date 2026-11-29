/**
 * Testy robots.txt utility (bod 20 v opravy-todo.md).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { checkRobots, isPathAllowed, parseRelevantGroup, resetRobotsCache } from './robots.js';

const fixture = `
# Komentář
User-agent: *
Disallow: /private/
Disallow: /tmp*.html
Allow: /public/

User-agent: BadBot
Disallow: /
`;

describe('parseRelevantGroup', () => {
  it('najde skupinu *', () => {
    const lines = parseRelevantGroup(fixture, '*');
    expect(lines.join('\n')).toContain('/private/');
    expect(lines.join('\n')).not.toContain('BadBot');
  });

  it('pro specifického agenta použije jeho skupinu', () => {
    const lines = parseRelevantGroup(fixture, 'BadBot');
    expect(lines).toEqual(['Disallow: /']);
  });

  it('neznámý agent dostane skupinu *', () => {
    const lines = parseRelevantGroup(fixture, 'OtherBot');
    expect(lines.join('\n')).toContain('/private/');
  });
});

describe('isPathAllowed', () => {
  const lines = ['Disallow: /private/', 'Disallow: /tmp*.html', 'Allow: /public/', 'Disallow:'];

  it.each([
    ['/inzeraty/mobil', true],
    ['/private/secret', false],
    ['/public/list', true],
    ['/tmp1.html', false],
    ['/tmp-long.html', false],
    ['/normal/page', true],
  ])('%s → %s', (path, expected) => {
    expect(isPathAllowed(lines, path)).toBe(expected);
  });
});

describe('checkRobots', () => {
  beforeEach(() => {
    resetRobotsCache();
  });

  const makeFetch = (body: string) => async (url: string) => {
    if (!url.includes('robots.txt')) throw new Error('unexpected url');
    return { ok: true, status: 200, text: async () => body };
  };

  it('blokuje cestu zakázanou v robots.txt', async () => {
    const result = await checkRobots('https://www.bazos.cz/private/x', makeFetch(fixture));
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('přeskočeno dle robots.txt');
  });

  it('povolí cestu mimo zakázané prefixy', async () => {
    const result = await checkRobots('https://www.bazos.cz/inzeraty/mobil', makeFetch(fixture));
    expect(result.allowed).toBe(true);
  });

  it('při chybě načtení povolí (fail-open)', async () => {
    const result = await checkRobots(
      'https://example.com/page',
      async () => { throw new Error('network down'); },
    );
    expect(result.allowed).toBe(true);
  });

  it('HTTP 404 na robots.txt povolí', async () => {
    const result = await checkRobots(
      'https://missing.com/page',
      async () => ({ ok: false, status: 404, text: async () => '' }),
    );
    expect(result.allowed).toBe(true);
  });
});
