import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from './app.js';
import { initDb } from './database.js';
import { closeDbConnections } from './database/connection.js';
import { startJob, getJob, listEvents, JobConflictError } from './services/jobs.service.js';

const KEY = 'jobs-key';
const auth = (r: request.Test) => r.set('x-api-key', KEY);
const waitFor = async (id: string, status: string) => {
  for (let i = 0; i < 50; i++) {
    const job = await getJob(id);
    if (job?.status === status) return job;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`job ${id} nedosáhl stavu ${status}`);
};

describe('Fáze 1c: joby, události, audit', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-jobs-')), 'test.db');
    process.env.API_KEY = KEY;
    await initDb();
  }, 60000);

  afterAll(async () => {
    delete process.env.API_KEY;
    await closeDbConnections();
  });

  it('compare job doběhne, výsledek a událost existují', async () => {
    const res = await auth(request(app).post('/jobs/compare')).send({ comparisonMethod: 'local-keyword' });
    expect(res.status).toBe(202);
    const job = await waitFor(res.body.jobId, 'done');
    expect(job.progress).toBe(100);
    expect(job.result.data).toEqual([]);
    const events = await listEvents(0);
    expect(events.some((e) => e.type === 'job_done')).toBe(true);
    const viaApi = await auth(request(app).get('/events?after=0'));
    expect(viaApi.body.cursor).toBeGreaterThan(0);
  });

  it('zámek souběhu: druhý job stejného typu je odmítnut', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const id = await startJob('scrape', {}, async () => { await gate; return { ok: true }; });
    await expect(startJob('scrape', {}, async () => ({}))).rejects.toBeInstanceOf(JobConflictError);
    release();
    await waitFor(id, 'done');
  });

  it('kooperativní zrušení', async () => {
    const id = await startJob('automation', {}, async (ctx) => {
      for (let i = 0; i < 100; i++) {
        if (await ctx.isCancelled()) throw new Error('__cancelled__');
        await new Promise((r) => setTimeout(r, 20));
      }
      return {};
    });
    const res = await auth(request(app).post(`/jobs/${id}/cancel`)).send({});
    expect(res.status).toBe(200);
    await waitFor(id, 'cancelled');
  });

  it('audit zápisů bez tajemství', async () => {
    await auth(request(app).post('/alerts/config')).send({ telegramBotToken: 'super-tajny-token', telegramChatId: '1' });
    await new Promise((r) => setTimeout(r, 300));
    const { queryAll } = await import('./utils/index.js');
    const rows = await queryAll<any>('SELECT * FROM audit_log', []);
    const text = JSON.stringify(rows);
    expect(text).toContain('/alerts/config');
    expect(text).not.toContain('super-tajny-token');
  });

  it('jobs list/get a 404', async () => {
    const list = await auth(request(app).get('/jobs'));
    expect(list.body.jobs.length).toBeGreaterThan(0);
    expect((await auth(request(app).get('/jobs/neexistuje'))).status).toBe(404);
  });
});
