import { describe, it, expect, vi } from 'vitest';
import { SourceGuard, RobotsDisallowedError, isPathAllowed, parseRetryAfterMs } from './source-guard.js';

const harness = (robots: string | null = 'User-agent: *\nAllow: /') => {
  let t = 0; const sleeps: number[] = [];
  const guard = new SourceGuard({
    minIntervalMs: 2000, cacheTtlMs: 60_000, robotsTtlMs: 3_600_000,
    now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; },
    fetchRobots: async () => robots, onWarn: () => undefined,
  });
  return { guard, sleeps, advance: (ms: number) => { t += ms; } };
};

describe('SourceGuard (INZ-02)', () => {
  it('opakované načtení v TTL jde z cache, po TTL znovu na síť', async () => {
    const { guard, advance } = harness();
    const loader = vi.fn(async () => '<html>1</html>');
    expect(await guard.fetchHtml('https://mobil.bazos.cz/apple/', loader)).toContain('1');
    expect(await guard.fetchHtml('https://mobil.bazos.cz/apple/', loader)).toContain('1');
    expect(loader).toHaveBeenCalledTimes(1);
    advance(60_001);
    await guard.fetchHtml('https://mobil.bazos.cz/apple/', loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });
  it('dotazy na stejný host dodrží minimální interval i při souběhu', async () => {
    const { guard, sleeps } = harness();
    const starts: number[] = [];
    const loader = async () => { starts.push(sleeps.reduce((a, b) => a + b, 0)); return 'x'; };
    await Promise.all([
      guard.fetchHtml('https://mobil.bazos.cz/a/', loader),
      guard.fetchHtml('https://mobil.bazos.cz/b/', loader),
      guard.fetchHtml('https://mobil.bazos.cz/c/', loader),
    ]);
    expect(sleeps).toEqual([2000, 2000]);
  });
  it('jiný host není throttlován prvním', async () => {
    const { guard, sleeps } = harness();
    await guard.fetchHtml('https://mobil.bazos.cz/a/', async () => 'x');
    await guard.fetchHtml('https://mobil.bazos.sk/a/', async () => 'x');
    expect(sleeps).toEqual([]);
  });
  it('cesta zakázaná robots.txt se nenačítá', async () => {
    const { guard } = harness('User-agent: *\nDisallow: /inzerat/');
    const loader = vi.fn(async () => 'x');
    await expect(guard.fetchHtml('https://mobil.bazos.cz/inzerat/1.php', loader))
      .rejects.toBeInstanceOf(RobotsDisallowedError);
    expect(loader).not.toHaveBeenCalled();
  });
  it('isPathAllowed: Allow delší než Disallow vyhrává, cizí agent se ignoruje', () => {
    const txt = 'User-agent: JinyBot\nDisallow: /\n\nUser-agent: *\nDisallow: /inzerat/\nAllow: /inzerat/verejny';
    expect(isPathAllowed(txt, '/inzerat/1.php')).toBe(false);
    expect(isPathAllowed(txt, '/inzerat/verejny1.php')).toBe(true);
    expect(isPathAllowed(txt, '/apple/')).toBe(true);
  });
  it('souběžné načtení téže URL = jeden dotaz na síť (inflight dedupe)', async () => {
    const { guard } = harness();
    const loader = vi.fn(async () => '<html>sdilene</html>');
    const [a, b] = await Promise.all([
      guard.fetchHtml('https://mobil.bazos.cz/apple/', loader),
      guard.fetchHtml('https://mobil.bazos.cz/apple/', loader),
    ]);
    expect(a).toBe(b);
    expect(loader).toHaveBeenCalledTimes(1);
  });
  it('chyba loaderu se necachuje, další volání to zkusí znovu', async () => {
    const { guard } = harness();
    const loader = vi.fn()
      .mockRejectedValueOnce(new Error('429'))
      .mockResolvedValueOnce('<html>ok</html>');
    await expect(guard.fetchHtml('https://mobil.bazos.cz/apple/', loader)).rejects.toThrow('429');
    expect(await guard.fetchHtml('https://mobil.bazos.cz/apple/', loader)).toContain('ok');
    expect(loader).toHaveBeenCalledTimes(2);
  });
  it('parseRetryAfterMs: sekundy, HTTP datum, neplatná hodnota', () => {
    const now = Date.parse('2026-12-27T00:00:00Z');
    expect(parseRetryAfterMs('60', now, 1000)).toBe(60_000);
    expect(parseRetryAfterMs(2, now, 1000)).toBe(2_000);
    expect(parseRetryAfterMs('0', now, 1000)).toBe(0);
    expect(parseRetryAfterMs(new Date(now + 30_000).toUTCString(), now, 1000)).toBe(30_000);
    expect(parseRetryAfterMs(new Date(now - 30_000).toUTCString(), now, 1000)).toBe(0);
    expect(parseRetryAfterMs(undefined, now, 1000)).toBe(1000);
    expect(parseRetryAfterMs('nesmysl', now, 1000)).toBe(1000);
    expect(parseRetryAfterMs('3600', now, 1000)).toBe(3_600_000);
    expect(parseRetryAfterMs(new Date(now + 3_600_000).toUTCString(), now, 1000)).toBe(3_600_000);
  });
});
