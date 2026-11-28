/**
 * Přidává hlavičku `x-api-key` ke všem požadavkům na backend API.
 *
 * Pozor: hodnota `VITE_BACKEND_API_KEY` je součástí JS balíčku, takže chrání API před cizími
 * weby a klienty bez klíče (v kombinaci s CORS allowlistem), ne před uživatelem aplikace.
 * Pro veřejné nasazení použij reverzní proxy s přihlášením.
 */

type FetchFn = typeof fetch;

export const installApiKeyFetch = (options: { apiKey?: string; apiBase?: string } = {}): void => {
  const env = (import.meta as any).env ?? {};
  const apiKey: string | undefined = options.apiKey ?? env.VITE_BACKEND_API_KEY;
  const apiBase: string = options.apiBase ?? env.VITE_API_URL ?? 'http://localhost:3001';

  if (!apiKey || typeof window === 'undefined' || (window.fetch as any).__apiKeyPatched) return;

  const original: FetchFn = window.fetch.bind(window);
  const patched = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(apiBase)) return original(input, init);

    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('x-api-key', apiKey);
    return original(input, { ...init, headers });
  }) as FetchFn & { __apiKeyPatched?: boolean };
  patched.__apiKeyPatched = true;
  window.fetch = patched;
};
