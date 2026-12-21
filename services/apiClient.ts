/**
 * Centrální API klient frontendu. Jediné místo s adresou backendu a API klíčem.
 * Konfigurace: VITE_API_URL (výchozí http://localhost:3001), VITE_BACKEND_API_KEY.
 */
export const API_BASE: string =
  (import.meta as any).env?.VITE_API_URL || 'http://localhost:3001';

const apiKey = (): string => (import.meta as any).env?.VITE_BACKEND_API_KEY || '';

export const apiFetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
  const headers = new Headers(init.headers || {});
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const key = apiKey();
  if (key && !headers.has('x-api-key')) headers.set('x-api-key', key);
  return fetch(`${API_BASE}${path}`, { ...init, headers });
};

export const apiGet = async <T = any>(path: string): Promise<T> => {
  const res = await apiFetch(path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Server vrátil chybu ${res.status}`);
  return data as T;
};

export const apiPost = async <T = any>(path: string, body: unknown = {}): Promise<T> => {
  const res = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Server vrátil chybu ${res.status}`);
  return data as T;
};

export interface JobState {
  id: string;
  type: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  result: any;
  error: string | null;
}

/** Spustí dlouhou operaci jako job a polluje progress, dokud neskončí. */
export const runJob = async (
  path: string,
  body: unknown,
  onProgress?: (job: JobState) => void,
  pollMs = 1500,
): Promise<any> => {
  const started = await apiPost<{ jobId: string }>(path, body);
  for (;;) {
    const { job } = await apiGet<{ job: JobState }>(`/jobs/${started.jobId}`);
    onProgress?.(job);
    if (job.status === 'done') return job.result;
    if (job.status === 'failed') throw new Error(job.error || job.message || 'Job selhal.');
    if (job.status === 'cancelled') throw new Error('Operace byla zrušena.');
    await new Promise((r) => setTimeout(r, pollMs));
  }
};
