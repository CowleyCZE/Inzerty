/**
 * Respektování robots.txt (bod 20 v opravy-todo.md).
 *
 * - Načte a cachuje robots.txt cílové domény (TTL 1 h).
 * - Podporuje skupiny User-agent a pravidla Disallow/Allow (prefixová
 *   shoda, `*` jako wildcard, `^` kotva na konci).
 * - Při chybě načtení nebo netextové odpovědi selže otevřeně
 *   (povoleno) – robots.txt nesmí zablokovat provoz kvůli výpadku.
 */

interface RobotsGroup {
  agents: string[];
  lines: string[];
}

interface RobotsCacheEntry {
  txt: string;
  fetchedAt: number;
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, RobotsCacheEntry>();

const normalizePath = (path: string): string => {
  let p = path.trim();
  if (p.startsWith('^')) p = p.slice(1);
  if (p.endsWith('^')) p = p.slice(0, -1);
  return p;
};

const wildcardToRegex = (pattern: string): RegExp => {
  const escaped = pattern.replace(/[.+?{}()[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}`);
};

export const parseGroups = (robotsTxt: string): RobotsGroup[] => {
  const groups: RobotsGroup[] = [];
  let agents: string[] = [];
  let lines: string[] = [];
  let collecting = false;

  const flush = () => {
    if (collecting) groups.push({ agents, lines });
    agents = [];
    lines = [];
  };

  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = (rawLine.split('#')[0] ?? '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (key === 'user-agent') {
      if (agents.length && lines.length) flush();
      if (agents.length && !lines.length) {
        agents.push(value);
      } else {
        collecting = true;
        agents = [value];
      }
      continue;
    }
    if (key === 'allow' || key === 'disallow') {
      if (!agents.length) continue;
      collecting = true;
      lines.push(line);
    }
  }
  flush();
  return groups;
};

export const parseRelevantGroup = (robotsTxt: string, agent = '*'): string[] => {
  const groups = parseGroups(robotsTxt);
  const agentLower = agent.toLowerCase();
  const specific = groups.filter((g) =>
    g.agents.some((a) => a.toLowerCase() !== '*' && agentLower.includes(a.toLowerCase())),
  );
  const chosen = specific.length
    ? specific
    : groups.filter((g) => g.agents.some((a) => a.toLowerCase() === '*'));
  return chosen.flatMap((g) => g.lines);
};

export const isPathAllowed = (lines: string[], urlPath: string): boolean => {
  let longestMatch: { rule: 'allow' | 'disallow'; length: number } | null = null;

  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key !== 'allow' && key !== 'disallow') continue;

    if (value === '') {
      if (key === 'disallow' && !longestMatch) {
        longestMatch = { rule: 'allow', length: 0 };
      }
      continue;
    }

    const normalized = normalizePath(value);
    if (!wildcardToRegex(normalized).test(urlPath)) continue;

    if (!longestMatch || normalized.length > longestMatch.length) {
      longestMatch = { rule: key, length: normalized.length };
    }
  }

  return longestMatch?.rule !== 'disallow';
};

export const checkRobots = async (
  url: string,
  fetchImpl: (url: string) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }> = fetch,
): Promise<{ allowed: boolean; reason?: string }> => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { allowed: true };
  }
  const origin = parsed.origin;

  let entry = cache.get(origin);
  if (!entry || Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    try {
      const res = await fetchImpl(`${origin}/robots.txt`);
      if (!res.ok) {
        return { allowed: true, reason: `robots.txt nedostupný (HTTP ${res.status})` };
      }
      const body = (await res.text()).slice(0, 512 * 1024);
      if (/<html|<!doctype/i.test(body.slice(0, 200))) {
        return { allowed: true, reason: 'robots.txt vypadá jako HTML' };
      }
      entry = { txt: body, fetchedAt: Date.now() };
      cache.set(origin, entry);
    } catch {
      return { allowed: true, reason: 'robots.txt se nepodařilo načíst' };
    }
  }

  const lines = parseRelevantGroup(entry.txt, '*');
  const allowed = isPathAllowed(lines, parsed.pathname + parsed.search);
  if (allowed) return { allowed };
  return { allowed, reason: 'přeskočeno dle robots.txt' };
};

/** Vyčistí cache (pro testy). */
export const resetRobotsCache = (): void => cache.clear();
