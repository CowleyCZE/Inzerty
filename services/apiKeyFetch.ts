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

  const defaultBase = 'http://localhost:3001';
  if (typeof window === 'undefined' || (window.fetch as any).__apiKeyPatched) return;
  if (!apiKey && apiBase === defaultBase) return;

  const original: FetchFn = window.fetch.bind(window);
  const patched = ((input: RequestInfo | URL, init?: RequestInit) => {
    let url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const isBackend = url.startsWith(apiBase) || url.startsWith(defaultBase);
    if (!isBackend) return original(input, init);
    if (apiBase !== defaultBase && url.startsWith(defaultBase)) url = apiBase + url.slice(defaultBase.length);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (apiKey) headers.set('x-api-key', apiKey);
    return original(url, { ...init, headers });
  }) as FetchFn & { __apiKeyPatched?: boolean };
  patched.__apiKeyPatched = true;
  window.fetch = patched;
};
