/**
 * Smoke testy obnovených endpointů (body 5-8 v opravy-todo.md).
 * Ověřují, že endpointy volané frontendem existují a vrací 200 s očekávaným tvarem.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from './app.js';
import { initDb } from './database/init.js';
import { closeDbConnections } from './database/connection.js';

describe('Obnovené endpointy (body 5-8)', () => {
  beforeAll(async () => {
    await initDb();
  });

  afterAll(async () => {
    await closeDbConnections();
  });

  describe('Bod 5 – /fraud/*', () => {
    it('GET /fraud/thresholds', async () => {
      const res = await request(app).get('/fraud/thresholds');
      expect(res.status).toBe(200);
    });

    it('GET /fraud/flags', async () => {
      const res = await request(app).get('/fraud/flags');
      expect(res.status).toBe(200);
    });

    it('GET /fraud/report', async () => {
      const res = await request(app).get('/fraud/report');
      expect(res.status).toBe(200);
    });

    it('GET /fraud/seller-reputation/:id', async () => {
      const res = await request(app).get('/fraud/seller-reputation/test-seller');
      expect(res.status).toBe(200);
    });
  });

  describe('Bod 6 – /priority/*', () => {
    it('GET /priority/weights', async () => {
      const res = await request(app).get('/priority/weights');
      expect(res.status).toBe(200);
    });

    it('GET /priority/user-capacity', async () => {
      const res = await request(app).get('/priority/user-capacity');
      expect(res.status).toBe(200);
    });

    it('GET /priority/dashboard', async () => {
      const res = await request(app).get('/priority/dashboard');
      expect(res.status).toBe(200);
    });
  });

  describe('Bod 7 – /negotiation/*, /conversations/*', () => {
    it('GET /negotiation/settings', async () => {
      const res = await request(app).get('/negotiation/settings');
      expect(res.status).toBe(200);
    });

    it('GET /negotiation/stats', async () => {
      const res = await request(app).get('/negotiation/stats');
      expect(res.status).toBe(200);
    });

    it('GET /negotiation/logs', async () => {
      const res = await request(app).get('/negotiation/logs');
      expect(res.status).toBe(200);
    });

    it('GET /conversations/history', async () => {
      const res = await request(app).get('/conversations/history');
      expect(res.status).toBe(200);
    });
  });

  describe('Bod 8 – /deals/*, /analytics*, /automation/run-all', () => {
    it('GET /deals/pipeline', async () => {
      const res = await request(app).get('/deals/pipeline');
      expect(res.status).toBe(200);
    });

    it('GET /deals/pipeline-board', async () => {
      const res = await request(app).get('/deals/pipeline-board');
      expect(res.status).toBe(200);
    });

    it('GET /analytics vrací agregaci', async () => {
      const res = await request(app).get('/analytics');
      expect(res.status).toBe(200);
      expect(res.body.analytics).toHaveProperty('total_deals');
      expect(res.body.analytics).toHaveProperty('closed_deals');
    });

    it('GET /analytics/period/30 vrací pole obchodů', async () => {
      const res = await request(app).get('/analytics/period/30');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.deals)).toBe(true);
    });

    it('GET /analytics/period/neplatne-vrati-400', async () => {
      const res = await request(app).get('/analytics/period/abc');
      expect(res.status).toBe(400);
    });

    it('POST /automation/run-all vrací výsledky kroků a summary', async () => {
      const res = await request(app).post('/automation/run-all').send({});
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.results)).toBe(true);
      expect(res.body.results.length).toBeGreaterThanOrEqual(5);
      for (const step of res.body.results) {
        expect(step).toHaveProperty('step');
        expect(step).toHaveProperty('success');
      }
      expect(res.body.summary).toHaveProperty('total');
    });
  });

  describe('Bod 23/24 – /meetings/*, /email/*', () => {
    it('GET /meetings/list', async () => {
      const res = await request(app).get('/meetings/list');
      expect(res.status).toBe(200);
    });

    it('GET /email/settings nevrací SMTP heslo', async () => {
      const res = await request(app).get('/email/settings');
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(/smtp_pass":\s*"[^*]/);
    });

    it('GET /email/templates', async () => {
      const res = await request(app).get('/email/templates');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.templates)).toBe(true);
    });
  });
});
