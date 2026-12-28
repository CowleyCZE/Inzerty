/**
 * SourceGuard (INZ-02): jediná brána pro HTTP dotazy na zdroj dat (Bazoš).
 * - per-host limit četnosti: mezi začátky dotazů na stejný host je
 *   nejméně minIntervalMs (výchozí 2 000 ms, env SCRAPE_MIN_INTERVAL_MS),
 *   dotazy se serializují frontou, takže limit platí i při souběhu;
 * - cache HTML odpovědí s TTL (výchozí 15 min, env SCRAPE_CACHE_TTL_MS,
 *   0 = vypnuto) – opakované načtení téže URL v TTL nejde na síť;
 * - robots.txt: načte se jednou za hodinu na host, pravidla pro
 *   User-agent * (a případně vlastní token) se vyhodnotí před dotazem;
 *   zakázaná cesta se nenačítá (chyba RobotsDisallowedError).
 *   Když robots.txt nejde načíst (síť/5xx), chová se fail-open, ale
 *   zaloguje varování – nedostupnost robots.txt není povolení porušovat
 *   podmínky zdroje, viz docs/zdroj-bazos-podminky-a-limity.md.
 * Čas a síť jsou injektovatelné kvůli testům bez reálného webu.
 */
/**
 * Převede hlavičku Retry-After na milisekundy. Hodnota je buď počet
 * sekund (ne milisekund!), nebo HTTP datum. Neplatná/chybějící hodnota
 * vrací fallbackMs; datum v minulosti znamená 0 (nečekat).
 */
// Strop čekání na Retry-After: delší požadavek zdroje respektujeme tím, že
// pokus ukončíme bez dalšího volání a zopakujeme v dalším běhu, místo
// uspání scrapu na hodiny nebo volání dřív, než zdroj dovolil.
export const MAX_RETRY_AFTER_MS = 300_000;
export const parseRetryAfterMs = (
  value: string | number | undefined | null,
  nowMs: number,
  fallbackMs: number,
): number => {
  if (value === undefined || value === null || value === '') return fallbackMs;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const at = Date.parse(String(value));
  if (!Number.isNaN(at)) return Math.max(0, at - nowMs);
  return fallbackMs;
};
export class RobotsDisallowedError extends Error {
  constructor(url: string) { super(`Cesta zakázaná robots.txt: ${url}`); this.name = 'RobotsDisallowedError'; }
}
export interface SourceGuardOptions {
  minIntervalMs?: number; cacheTtlMs?: number; robotsTtlMs?: number;
  now?: () => number; sleep?: (ms: number) => Promise<void>;
  fetchRobots?: (robotsUrl: string) => Promise<string | null>;
  userAgentToken?: string; onWarn?: (msg: string) => void;
}
const envInt = (name: string, fallback: number): number => {
  const v = Number(process.env[name]); return Number.isFinite(v) && v >= 0 ? v : fallback;
};
/** Vyhodnotí robots.txt pro danou cestu; nejdelší shodné pravidlo vyhrává, Allow má přednost při shodné délce. */
export const isPathAllowed = (robotsTxt: string, path: string, token = '*'): boolean => {
  let applies = false; let bestLen = -1; let allowed = true;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.split('#')[0]!.trim(); if (!line) continue;
    const idx = line.indexOf(':'); if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase(); const value = line.slice(idx + 1).trim();
    if (key === 'user-agent') { applies = value === '*' || value.toLowerCase() === token.toLowerCase(); continue; }
    if (!applies || (key !== 'allow' && key !== 'disallow') || !value) continue;
    const pattern = value.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$');
    if (new RegExp(`^${pattern}`).test(path) && value.length >= bestLen) {
      if (value.length > bestLen || key === 'allow') { bestLen = value.length; allowed = key === 'allow'; }
    }
  }
  return allowed;
};
export class SourceGuard {
  private readonly minIntervalMs: number; private readonly cacheTtlMs: number; private readonly robotsTtlMs: number;
  private readonly now: () => number; private readonly sleep: (ms: number) => Promise<void>;
  private readonly fetchRobots: (u: string) => Promise<string | null>;
  private readonly token: string; private readonly onWarn: (m: string) => void;
  private cache = new Map<string, { at: number; data: string }>();
  private inflight = new Map<string, Promise<string>>();
  private robots = new Map<string, { at: number; txt: string | null }>();
  private lastStart = new Map<string, number>(); private queues = new Map<string, Promise<unknown>>();
  constructor(opts: SourceGuardOptions = {}) {
    this.minIntervalMs = opts.minIntervalMs ?? envInt('SCRAPE_MIN_INTERVAL_MS', 2000);
    this.cacheTtlMs = opts.cacheTtlMs ?? envInt('SCRAPE_CACHE_TTL_MS', 15 * 60 * 1000);
    this.robotsTtlMs = opts.robotsTtlMs ?? 60 * 60 * 1000;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.fetchRobots = opts.fetchRobots ?? (async () => null);
    this.token = opts.userAgentToken ?? 'InzertyBot';
    this.onWarn = opts.onWarn ?? ((m) => console.warn(m));
  }
  /** Provede dotaz přes cache + robots + throttle. loader vrací HTML. */
  async fetchHtml(url: string, loader: () => Promise<string>): Promise<string> {
    const hit = this.cache.get(url);
    if (this.cacheTtlMs > 0 && hit && this.now() - hit.at < this.cacheTtlMs) return hit.data;
    // Souběžné načtení téže URL sdílí jeden dotaz na síť (jinak by oba
    // volající minuli cache a stáhli stránku dvakrát). Chyba se necachuje:
    // po dokončení se inflight záznam maže a další volání to zkusí znovu.
    const pending = this.inflight.get(url);
    if (pending) return pending;
    const run = (async () => {
      const u = new URL(url);
      await this.assertRobotsAllowed(u);
      const data = await this.throttled(u.host, loader);
      if (this.cacheTtlMs > 0) this.cache.set(url, { at: this.now(), data });
      return data;
    })();
    this.inflight.set(url, run);
    try { return await run; } finally { this.inflight.delete(url); }
  }
  clearCache(): void { this.cache.clear(); }
  /** Reset stavu pro testy: cache, robots i throttle nesmí prosakovat mezi testy. */
  resetForTests(): void { this.cache.clear(); this.robots.clear(); this.lastStart.clear(); this.inflight.clear(); }
  private async assertRobotsAllowed(u: URL): Promise<void> {
    let entry = this.robots.get(u.host);
    if (!entry || this.now() - entry.at >= this.robotsTtlMs) {
      let txt: string | null = null;
      try { txt = await this.fetchRobots(`${u.origin}/robots.txt`); }
      catch { this.onWarn(`[SourceGuard] robots.txt pro ${u.host} se nepodařilo načíst (fail-open, podmínky zdroje dál platí).`); }
      entry = { at: this.now(), txt }; this.robots.set(u.host, entry);
    }
    if (entry.txt && !isPathAllowed(entry.txt, u.pathname + u.search, this.token)) {
      throw new RobotsDisallowedError(u.href);
    }
  }
  private throttled<T>(host: string, task: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(host) ?? Promise.resolve();
    const run = prev.then(async () => {
      const wait = (this.lastStart.get(host) ?? -Infinity) + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastStart.set(host, this.now());
      return task();
    });
    this.queues.set(host, run.catch(() => undefined));
    return run;
  }
}
