/**
 * Pomocné funkce pro práci s tajnými hodnotami v konfiguraci (tokeny, webhook URL, klíče).
 * GET odpovědi vracejí jen masku; při uložení se maska ignoruje, takže se původní hodnota zachová.
 */

export const MASK_PREFIX = '••••';

export const maskSecret = (value: unknown): string => {
  if (typeof value !== 'string' || value === '') return '';
  return value.length > 8 ? `${MASK_PREFIX}${value.slice(-4)}` : MASK_PREFIX;
};

export const isMasked = (value: unknown): boolean =>
  typeof value === 'string' && value.startsWith(MASK_PREFIX);

type Spec = {
  /** Povolené klíče a jejich typ */
  fields: Record<string, 'string' | 'number' | 'boolean'>;
  /** Klíče, které jsou tajné (maskují se) */
  secrets: string[];
};

/** Slije příchozí tělo do existující konfigurace jen přes whitelist polí, bez prototype pollution. */
export const mergeConfig = <T extends Record<string, unknown>>(existing: T, incoming: unknown, spec: Spec): T => {
  const result: Record<string, unknown> = { ...existing };
  if (typeof incoming !== 'object' || incoming === null) return result as T;
  const body = incoming as Record<string, unknown>;

  for (const [key, type] of Object.entries(spec.fields)) {
    if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
    const value = body[key];
    if (typeof value !== type) continue;
    if (spec.secrets.includes(key) && isMasked(value)) continue;
    result[key] = type === 'number' && !Number.isFinite(value) ? existing[key] : value;
  }
  return result as T;
};

export const maskConfig = <T extends Record<string, unknown>>(config: T, secrets: string[]): Record<string, unknown> => {
  const result: Record<string, unknown> = { ...config };
  for (const key of secrets) {
    result[`has${key.charAt(0).toUpperCase()}${key.slice(1)}`] = Boolean(config[key]);
    result[key] = maskSecret(config[key]);
  }
  return result;
};
