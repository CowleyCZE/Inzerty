import type { Request, Response } from 'express';
import { getFollowUps, getDealState, initDealState, updateDealState } from '../database.js';
import { queryOne, runQuery } from '../utils/index.js';
import { wsService } from '../websocket.js';

const getLatestFollowup = async (matchKey: string): Promise<any | null> => {
  return queryOne<any>(
    `SELECT * FROM followup_schedule WHERE match_key = ? ORDER BY scheduled_at DESC, id DESC LIMIT 1`,
    [matchKey],
    `SELECT * FROM followup_schedule WHERE match_key = $1 ORDER BY scheduled_at DESC, id DESC LIMIT 1`,
    [matchKey],
  );
};

const updateLatestFollowup = async (matchKey: string, updates: { status?: string; scheduledAt?: string; sentAt?: string }): Promise<void> => {
  const followup = await getLatestFollowup(matchKey);
  if (!followup) {
    throw new Error('Follow-up not found');
  }

  await runQuery(
    `UPDATE followup_schedule
     SET status = ?,
         scheduled_at = COALESCE(?, scheduled_at),
         sent_at = COALESCE(?, sent_at)
     WHERE id = ?`,
    [updates.status || followup.status, updates.scheduledAt || null, updates.sentAt || null, followup.id],
    `UPDATE followup_schedule
     SET status = $1,
         scheduled_at = COALESCE($2, scheduled_at),
         sent_at = COALESCE($3, sent_at)
     WHERE id = $4`,
    [updates.status || followup.status, updates.scheduledAt || null, updates.sentAt || null, followup.id],
  );
};

const touchDealFollowup = async (matchKey: string, shouldPromoteToContacted = false): Promise<void> => {
  await initDealState(matchKey);
  const current = await getDealState(matchKey);
  const now = new Date().toISOString();

  if (shouldPromoteToContacted && current?.state === 'new') {
    await updateDealState(matchKey, 'contacted');
    return;
  }

  await runQuery(
    `UPDATE deal_states
     SET last_followup_at = ?, last_contact_at = COALESCE(last_contact_at, ?)
     WHERE match_key = ?`,
    [now, now, matchKey],
    `UPDATE deal_states
     SET last_followup_at = $1, last_contact_at = COALESCE(last_contact_at, $2)
     WHERE match_key = $3`,
    [now, now, matchKey],
  );
};

export const get = async (req: Request, res: Response): Promise<void> => {
  try {
    const options: { from?: string; to?: string; state?: string; overdue?: boolean } = {};
    if (typeof req.query.from === 'string') options.from = req.query.from;
    if (typeof req.query.to === 'string') options.to = req.query.to;
    if (typeof req.query.state === 'string') options.state = req.query.state;
    if (req.query.overdue === 'true') options.overdue = true;

    const followups = await getFollowUps(options);
    res.json({ followups });
  } catch {
    res.json({ followups: [] });
  }
};

export const getSummary = async (_req: Request, res: Response): Promise<void> => {
  const rows = await getFollowUps({});
  const now = new Date();
  const overdue = rows.filter((row) => new Date(row.follow_up_at).getTime() < now.getTime());
  const today = rows.filter((row) => {
    const date = new Date(row.follow_up_at);
    return date.toDateString() === now.toDateString();
  });
  const tomorrow = rows.filter((row) => {
    const date = new Date(row.follow_up_at);
    const tomorrowDate = new Date(now);
    tomorrowDate.setDate(now.getDate() + 1);
    return date.toDateString() === tomorrowDate.toDateString();
  });
  const weekEnd = new Date(now);
  weekEnd.setDate(now.getDate() + 7);
  const thisWeek = rows.filter((row) => {
    const date = new Date(row.follow_up_at);
    return date >= now && date <= weekEnd;
  });

  res.json({
    overdue: { count: overdue.length, items: overdue },
    today: { count: today.length, items: today },
    tomorrow: { count: tomorrow.length, items: tomorrow },
    thisWeek: { count: thisWeek.length, items: thisWeek },
  });
};

export const sendReminder = async (req: Request, res: Response): Promise<void> => {
  const matchKey = req.params.matchKey;
  const reminder = await getLatestFollowup(matchKey);
  if (reminder) {
    await updateLatestFollowup(matchKey, { status: 'sent', sentAt: new Date().toISOString() });
    await touchDealFollowup(matchKey, true);
  }
  wsService.broadcast({
    type: 'meeting_reminder',
    title: 'Follow-up reminder',
    message: `Reminder for ${matchKey}`,
    timestamp: new Date().toISOString(),
    priority: 'medium',
    data: { matchKey, reminder, payload: req.body || {} },
  });
  res.json({ success: true, message: 'Reminder sent' });
};

export const snooze = async (req: Request, res: Response): Promise<void> => {
  const matchKey = req.params.matchKey;
  const hours = Math.max(1, Number(req.body?.hours ?? 24));
  const followup = await getLatestFollowup(matchKey);
  if (!followup) {
    res.status(404).json({ success: false, message: 'Follow-up not found' });
    return;
  }

  const scheduledAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  await updateLatestFollowup(matchKey, { status: 'pending', scheduledAt });
  await touchDealFollowup(matchKey);

  res.json({ success: true, followup: { ...followup, status: 'pending', scheduled_at: scheduledAt } });
};

export const claim = async (req: Request, res: Response): Promise<void> => {
  const matchKey = req.params.matchKey;
  const followup = await getLatestFollowup(matchKey);
  if (!followup) {
    res.status(404).json({ success: false, message: 'Follow-up not found' });
    return;
  }

  const now = new Date().toISOString();
  await updateLatestFollowup(matchKey, { status: 'claimed', sentAt: now });
  await touchDealFollowup(matchKey, true);

  res.json({ success: true, followup: { ...followup, status: 'claimed', sent_at: now }, dealState: await getDealState(matchKey) });
};

export const complete = async (req: Request, res: Response): Promise<void> => {
  const matchKey = req.params.matchKey;
  const followup = await getLatestFollowup(matchKey);
  if (!followup) {
    res.status(404).json({ success: false, message: 'Follow-up not found' });
    return;
  }

  const now = new Date().toISOString();
  await updateLatestFollowup(matchKey, { status: 'sent', sentAt: now });
  await touchDealFollowup(matchKey, true);

  res.json({ success: true, followup: { ...followup, status: 'sent', sent_at: now }, dealState: await getDealState(matchKey) });
};

/** Akce follow-upu pro MCP; vrací null, když follow-up neexistuje (kromě remind, který jen vysílá WS). */
export const followupAction = async (
  matchKey: string,
  action: 'remind' | 'snooze' | 'claim' | 'complete',
  hours = 24,
): Promise<any | null> => {
  const followup = await getLatestFollowup(matchKey);
  if (action === 'remind') {
    if (followup) {
      await updateLatestFollowup(matchKey, { status: 'sent', sentAt: new Date().toISOString() });
      await touchDealFollowup(matchKey, true);
    }
    wsService.broadcast({
      type: 'meeting_reminder', title: 'Follow-up reminder',
      message: `Reminder for ${matchKey}`, timestamp: new Date().toISOString(),
      priority: 'medium', data: { matchKey, reminder: followup },
    });
    return { reminded: true, hadFollowup: !!followup };
  }
  if (!followup) return null;
  if (action === 'snooze') {
    const scheduledAt = new Date(Date.now() + Math.max(1, hours) * 60 * 60 * 1000).toISOString();
    await updateLatestFollowup(matchKey, { status: 'pending', scheduledAt });
    await touchDealFollowup(matchKey);
    return { ...followup, status: 'pending', scheduled_at: scheduledAt };
  }
  const now = new Date().toISOString();
  const status = action === 'claim' ? 'claimed' : 'sent';
  await updateLatestFollowup(matchKey, { status, sentAt: now });
  await touchDealFollowup(matchKey, true);
  return { ...followup, status, sent_at: now, dealState: await getDealState(matchKey) };
};
