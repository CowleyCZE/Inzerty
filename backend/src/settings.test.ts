import { describe, expect, it } from 'vitest';
import { sanitizeSettings } from './controllers/settings.controller.js';

describe('sanitizeSettings', () => {
  it('zahodí řetězcová tajemství, ale ponechá boolean příznaky a běžné nastavení', () => {
    const out = sanitizeSettings({
      brand: 'Apple',
      signature: 'S pozdravem, Cowley',
      envPrefs: {
        usePostgres: true,
        useProxy: false,
        ollamaUrl: 'http://localhost:11434',
        proxyPool: 'http://user:heslo@proxy.example:8080',
        postgresUrl: 'postgresql://postgres:heslo@localhost:5432/inzerty',
      },
      apiKey: 'tajny-klic',
      nested: { webhookUrl: 'https://example.com/hook', minProfit: 1000 },
    }) as any;

    expect(out.brand).toBe('Apple');
    expect(out.signature).toBe('S pozdravem, Cowley');
    expect(out.envPrefs.usePostgres).toBe(true);
    expect(out.envPrefs.useProxy).toBe(false);
    expect(out.envPrefs.ollamaUrl).toBe('http://localhost:11434');
    expect(out.envPrefs.proxyPool).toBeUndefined();
    expect(out.envPrefs.postgresUrl).toBeUndefined();
    expect(out.apiKey).toBeUndefined();
    expect(out.nested.webhookUrl).toBeUndefined();
    expect(out.nested.minProfit).toBe(1000);
  });
});
