/**
 * Asynchronní joby: scrape / compare / automation / recalculate.
 * Stav, progress a výsledek perzistují v tabulce jobs; události v events,
 * zápisy v audit_log. Zrušení je kooperativní (kontrola mezi kroky).
 */
import { randomUUID } from 'node:crypto';
import { queryAll, queryOne, runQuery } from '../utils/index.js';
import { usingPostgres } from '../database/connection.js';
import { pushRuntimeLog } from '../utils/logger.js';

const ph = (i: number): string => (usingPostgres() ? `$${i}` : '?');
const now = (): string => new Date().toISOString();

export type JobType = 'scrape' | 'compare' | 'automation' | 'recalculate';
export interface JobContext {
  progress: (pct: number, message: string) => Promise<void>;
  isCancelled: () => Promise<boolean>;
}

const running = new Set<string>(); // zámek souběhu per typ jobu

const sanitize = (value: unknown, depth = 0): unknown => {
  if (depth > 3) return undefined;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitize(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = /(pass|token|secret|api_?key|webhook)/i.test(k) ? '••••' : sanitize(v, depth + 1);
    }
    return out;
  }
  return typeof value === 'string' && value.length > 500 ? `${value.slice(0, 500)}…` : value;
};

export const emitEvent = async (type: string, title: string, message: string, data?: unknown): Promise<void> => {
  try {
    await runQuery(
      `INSERT INTO events (type, title, message, data_json, created_at) VALUES (${ph(1)}, ${ph(2)}, ${ph(3)}, ${ph(4)}, ${ph(5)})`,
      [type, title, message, data ? JSON.stringify(sanitize(data)) : null, now()],
      `INSERT INTO events (type, title, message, data_json, created_at) VALUES ($1, $2, $3, $4, $5)`,
      [type, title, message, data ? JSON.stringify(sanitize(data)) : null, now()],
    );
  } catch { /* události nesmí shodit hlavní operaci */ }
};

export const audit = async (action: string, detail?: unknown, actor = 'api'): Promise<void> => {
  try {
    await runQuery(
      `INSERT INTO audit_log (actor, action, detail_json, created_at) VALUES (${ph(1)}, ${ph(2)}, ${ph(3)}, ${ph(4)})`,
      [actor, action, detail ? JSON.stringify(sanitize(detail)) : null, now()],
      `INSERT INTO audit_log (actor, action, detail_json, created_at) VALUES ($1, $2, $3, $4)`,
      [actor, action, detail ? JSON.stringify(sanitize(detail)) : null, now()],
    );
  } catch { /* audit nesmí shodit hlavní operaci */ }
};

const updateJob = async (id: string, fields: Record<string, unknown>): Promise<void> => {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sqliteSet = keys.map((k) => `${k} = ?`).join(', ');
  const pgSet = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
  const values = keys.map((k) => fields[k]);
  await runQuery(
    `UPDATE jobs SET ${sqliteSet} WHERE id = ?`, [...values, id],
    `UPDATE jobs SET ${pgSet} WHERE id = $${keys.length + 1}`, [...values, id],
  );
};

export const getJob = async (id: string): Promise<any | null> => {
  const row = await queryOne<any>('SELECT * FROM jobs WHERE id = ?', [id], 'SELECT * FROM jobs WHERE id = $1', [id]);
  return row ? shapeJob(row) : null;
};

const shapeJob = (row: any) => ({
  id: row.id, type: row.type, status: row.status,
  progress: Number(row.progress || 0), message: row.message || '',
  result: row.result_json ? JSON.parse(row.result_json) : null,
  error: row.error || null,
  cancelRequested: !!row.cancel_requested,
  createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at,
});

export const listJobs = async (limit = 50, offset = 0): Promise<any[]> => {
  const rows = await queryAll<any>(
    `SELECT * FROM jobs ORDER BY created_at DESC LIMIT ${ph(1)} OFFSET ${ph(2)}`, [limit, offset],
    `SELECT * FROM jobs ORDER BY created_at DESC LIMIT $1 OFFSET $2`, [limit, offset],
  );
  return rows.map(shapeJob);
};

export const cancelJob = async (id: string): Promise<boolean> => {
  const job = await getJob(id);
  if (!job || ['done', 'failed', 'cancelled'].includes(job.status)) return false;
  await updateJob(id, { cancel_requested: 1, message: 'Zrušení vyžádáno…' });
  return true;
};

export const listEvents = async (afterId = 0, limit = 100): Promise<any[]> => {
  const rows = await queryAll<any>(
    `SELECT * FROM events WHERE id > ${ph(1)} ORDER BY id ASC LIMIT ${ph(2)}`, [afterId, limit],
    `SELECT * FROM events WHERE id > $1 ORDER BY id ASC LIMIT $2`, [afterId, limit],
  );
  return rows.map((r: any) => ({
    id: Number(r.id), type: r.type, title: r.title, message: r.message,
    data: r.data_json ? JSON.parse(r.data_json) : null, createdAt: r.created_at,
  }));
};

export class JobConflictError extends Error {}

/** Spustí job na pozadí; stejný typ nesmí běžet dvakrát. Vrací jobId okamžitě. */
export const startJob = async (
  type: JobType,
  params: unknown,
  runner: (ctx: JobContext) => Promise<unknown>,
): Promise<string> => {
  if (running.has(type)) throw new JobConflictError(`Job typu ${type} už běží.`);
  const id = randomUUID();
  await runQuery(
    `INSERT INTO jobs (id, type, status, progress, message, params_json, created_at) VALUES (${ph(1)}, ${ph(2)}, 'queued', 0, 'Ve frontě', ${ph(3)}, ${ph(4)})`,
    [id, type, JSON.stringify(sanitize(params)), now()],
    `INSERT INTO jobs (id, type, status, progress, message, params_json, created_at) VALUES ($1, $2, 'queued', 0, 'Ve frontě', $3, $4)`,
    [id, type, JSON.stringify(sanitize(params)), now()],
  );
  running.add(type);
  void (async () => {
    const ctx: JobContext = {
      progress: async (pct, message) => updateJob(id, { progress: Math.max(0, Math.min(100, Math.round(pct))), message }),
      isCancelled: async () => {
        const row = await queryOne<any>('SELECT cancel_requested FROM jobs WHERE id = ?', [id], 'SELECT cancel_requested FROM jobs WHERE id = $1', [id]);
        return !!row?.cancel_requested;
      },
    };
    try {
      await updateJob(id, { status: 'running', started_at: now(), progress: 1, message: 'Běží…' });
      if (await ctx.isCancelled()) throw new Error('__cancelled__');
      const result = await runner(ctx);
      if (await ctx.isCancelled()) throw new Error('__cancelled__');
      await updateJob(id, { status: 'done', progress: 100, message: 'Hotovo', result_json: JSON.stringify(result ?? null), finished_at: now() });
      await emitEvent('job_done', `Job ${type} dokončen`, 'Operace proběhla úspěšně.', { jobId: id, type });
      await audit(`job.${type}.done`, { jobId: id });
    } catch (error) {
      const cancelled = error instanceof Error && error.message === '__cancelled__';
      const message = cancelled ? 'Zrušeno uživatelem' : error instanceof Error ? error.message : 'Neznámá chyba';
      await updateJob(id, { status: cancelled ? 'cancelled' : 'failed', message, error: cancelled ? null : message, finished_at: now() }).catch(() => undefined);
      await emitEvent(cancelled ? 'job_cancelled' : 'job_failed', `Job ${type} ${cancelled ? 'zrušen' : 'selhal'}`, message, { jobId: id, type });
      pushRuntimeLog(`Job ${type} ${id}: ${message}`, cancelled ? 'system' : 'error');
    } finally {
      running.delete(type);
    }
  })();
  return id;
};
