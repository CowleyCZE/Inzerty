import { describe, it, expect, vi, afterEach } from 'vitest';
import { installApiKeyFetch } from './apiKeyFetch';

describe('installApiKeyFetch', () => {
  const originalFetch = window.fetch;
  afterEach(() => {
    window.fetch = originalFetch;
  });

  it('přidá x-api-key jen k požadavkům na backend', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{}'));
    window.fetch = mock as unknown as typeof fetch;
    installApiKeyFetch({ apiKey: 'tajny', apiBase: 'http://localhost:3001' });

    await window.fetch('http://localhost:3001/logs');
    await window.fetch('https://example.com/x');

    const backendHeaders = mock.mock.calls[0][1].headers as Headers;
    expect(backendHeaders.get('x-api-key')).toBe('tajny');
    expect(mock.mock.calls[1][1]).toBeUndefined();
  });

  it('bez klíče fetch nemění', () => {
    const mock = vi.fn();
    window.fetch = mock as unknown as typeof fetch;
    installApiKeyFetch();
    expect(window.fetch).toBe(mock);
  });
});
