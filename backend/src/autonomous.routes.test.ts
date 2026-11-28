import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from './app.js';
import { clearDatabase, initDb, initDealState, getDealState } from './database/index.js';
import { closeDbConnections } from './database/connection.js';
import { runQuery } from './utils/index.js';

const seedFollowup = async (matchKey: string, scheduledAt: string) => {
  await runQuery(
    `INSERT INTO match_meta (match_key, status, note, priority, last_action_at, resolved, follow_up_at, follow_up_state, checklist_json)
     VALUES (?, 'open', '', 'medium', ?, 0, ?, 'waiting', '[]')
     ON CONFLICT(match_key) DO NOTHING`,
    [matchKey, scheduledAt, scheduledAt],
    `INSERT INTO match_meta (match_key, status, note, priority, last_action_at, resolved, follow_up_at, follow_up_state, checklist_json)
     VALUES ($1, 'open', '', 'medium', $2, FALSE, $3, 'waiting', '[]')
     ON CONFLICT(match_key) DO NOTHING`,
    [matchKey, scheduledAt, scheduledAt],
  );
  await initDealState(matchKey);
  await runQuery(
    `INSERT INTO followup_schedule (match_key, scheduled_at, sent_at, status, template_type, channel, is_ai_generated)
     VALUES (?, ?, NULL, 'pending', 'gentle_reminder', 'email', 1)`,
    [matchKey, scheduledAt],
    `INSERT INTO followup_schedule (match_key, scheduled_at, sent_at, status, template_type, channel, is_ai_generated)
     VALUES ($1, $2, NULL, 'pending', 'gentle_reminder', 'email', 1)`,
    [matchKey, scheduledAt],
  );
};

describe('Autonomous Routes', () => {
  beforeAll(async () => {
    await initDb();
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await closeDbConnections();
  });

  it('serves priority settings and weights', async () => {
    const getRes = await request(app).get('/priority/weights');
    expect(getRes.status).toBe(200);
    expect(getRes.body).toHaveProperty('weights');

    const postRes = await request(app)
      .post('/priority/weights')
      .send({
        profit_weight: 40,
        trust_weight: 20,
        urgency_weight: 20,
        market_weight: 10,
        capacity_weight: 10,
      });
    expect(postRes.status).toBe(200);
    expect(postRes.body.weights.profit_weight).toBe(40);
  });

  it('persists email settings', async () => {
    const saveRes = await request(app)
      .post('/email/settings')
      .send({
        smtp_host: 'smtp.example.com',
        smtp_port: 587,
        from_email: 'bot@example.com',
        from_name: 'Inzerty Bot',
        enabled: true,
      });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.settings.from_email).toBe('bot@example.com');
  });

  it('serves fraud thresholds and report endpoints', async () => {
    const thresholdsRes = await request(app).get('/fraud/thresholds');
    expect(thresholdsRes.status).toBe(200);
    expect(thresholdsRes.body).toHaveProperty('thresholds');

    const reportRes = await request(app).get('/fraud/report');
    expect(reportRes.status).toBe(200);
    expect(reportRes.body).toHaveProperty('report');
  });

  it('exposes negotiation and meeting endpoints', async () => {
    const negotiationRes = await request(app).get('/negotiation/settings');
    expect(negotiationRes.status).toBe(200);

    const meetingRes = await request(app)
      .post('/meeting/suggest')
      .send({ matchKey: 'm1', offerLocation: 'Praha', demandLocation: 'Praha' });
    expect(meetingRes.status).toBe(200);
    expect(Array.isArray(meetingRes.body.suggestions)).toBe(true);
  });

  it('returns pipeline and automation responses', async () => {
    const pipelineRes = await request(app).get('/deals/pipeline');
    expect(pipelineRes.status).toBe(200);
    expect(pipelineRes.body).toHaveProperty('pipeline');

    const overviewRes = await request(app).get('/deals/overview');
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body).toHaveProperty('recentConversations');

    const healthRes = await request(app).get('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body).toHaveProperty('backend', true);

    const automationRes = await request(app)
      .post('/automation/run-all')
      .send({ matchKey: 'offer__demand', match: { offer: {}, demand: {} } });
    expect(automationRes.status).toBe(200);
    expect(automationRes.body.summary.total).toBeGreaterThan(0);
  });

  it('returns daily report and conversations history', async () => {
    const reportRes = await request(app).get('/reports/daily');
    expect(reportRes.status).toBe(200);

    const conversationsRes = await request(app).get('/conversations/history');
    expect(conversationsRes.status).toBe(200);
    expect(Array.isArray(conversationsRes.body.history)).toBe(true);
  });

  it('supports followup reminder lifecycle actions', async () => {
    const matchKey = 'offer__demand';
    await seedFollowup(matchKey, new Date(Date.now() - 60 * 60 * 1000).toISOString());

    const remindRes = await request(app).post(`/followups/${matchKey}/remind`).send({ channel: 'email' });
    expect(remindRes.status).toBe(200);

    const snoozeRes = await request(app).post(`/followups/${matchKey}/snooze`).send({ hours: 12 });
    expect(snoozeRes.status).toBe(200);

    const claimRes = await request(app).post(`/followups/${matchKey}/claim`).send();
    expect(claimRes.status).toBe(200);

    const completeRes = await request(app).post(`/followups/${matchKey}/complete`).send();
    expect(completeRes.status).toBe(200);

    const dealState = await getDealState(matchKey);
    expect(dealState).not.toBeNull();
  });
});
