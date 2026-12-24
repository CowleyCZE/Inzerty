import { describe, it, expect } from 'vitest';
import { adFreshness, parseAdPostedDate, staleRiskFor } from './freshness.js';

describe('freshness: stáří inzerátů a staleRisk', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString();

  it('parsuje české datum z Bazoše i ISO', () => {
    expect(parseAdPostedDate('[20.12. 2026]', now)?.getDate()).toBe(20);
    expect(parseAdPostedDate('2026-12-20T10:00:00.000Z', now)?.toISOString())
      .toBe('2026-12-20T10:00:00.000Z');
    expect(parseAdPostedDate('nesmysl', now)).toBeNull();
    expect(parseAdPostedDate('', now)).toBeNull();
  });

  it('relativní „Dnes“ kotví ke scraped_at, ne k dnešku', () => {
    const fresh = adFreshness({ date_posted: 'Dnes', scraped_at: daysAgo(10) }, now);
    expect(fresh.ageDays).toBe(10);
    expect(fresh.lastSeenDaysAgo).toBe(10);
    const yesterday = adFreshness({ date_posted: 'Včera', scraped_at: daysAgo(3) }, now);
    expect(yesterday.ageDays).toBe(4);
  });

  it('bez časových polí je stáří neznámé (null) a riziko medium', () => {
    const unknown = adFreshness({}, now);
    expect(unknown).toEqual({ ageDays: null, lastSeenDaysAgo: null });
    const fresh = adFreshness({ date_posted: daysAgo(1), scraped_at: daysAgo(0) }, now);
    expect(staleRiskFor(unknown, fresh)).toBe('medium');
  });

  it('staleRisk prahy podle stáří a posledního vidění', () => {
    const at = (age: number, seen: number) => ({ ageDays: age, lastSeenDaysAgo: seen });
    expect(staleRiskFor(at(2, 0), at(5, 1))).toBe('low');
    expect(staleRiskFor(at(15, 0), at(5, 1))).toBe('medium');
    expect(staleRiskFor(at(5, 8), at(5, 1))).toBe('medium');
    expect(staleRiskFor(at(31, 0), at(5, 1))).toBe('high');
    expect(staleRiskFor(at(5, 15), at(5, 1))).toBe('high');
  });
});
