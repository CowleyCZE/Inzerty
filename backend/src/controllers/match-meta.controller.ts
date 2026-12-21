/**
 * Match Meta Controller - Správa metadat matchů
 */

import type { Request, Response } from 'express';
import { saveMatchMeta, getDailyMetaStats, getAllMatchMeta, getMatchMetaByKey } from '../database.js';
import { badRequest, isEnum, MATCH_STATUSES, PRIORITIES } from '../utils/validation.js';

export const list = async (_req: Request, res: Response): Promise<void> => {
  const rows = await getAllMatchMeta();
  const meta: Record<string, any> = {};
  for (const row of rows as any[]) {
    meta[row.match_key] = {
      matchKey: row.match_key, status: row.status, note: row.note, priority: row.priority,
      lastActionAt: row.last_action_at, resolved: !!row.resolved,
      followUpAt: row.follow_up_at, followUpState: row.follow_up_state,
      checklist: (() => { try { return JSON.parse(row.checklist_json || '{}'); } catch { return {}; } })(),
    };
  }
  res.json({ success: true, meta, count: rows.length });
};

export const getOne = async (req: Request, res: Response): Promise<void> => {
  const row: any = await getMatchMetaByKey(decodeURIComponent(String(req.params.matchKey)));
  if (!row) { res.status(404).json({ success: false, message: 'Metadata nenalezena.' }); return; }
  res.json({ success: true, meta: row });
};

export const save = async (req: Request, res: Response): Promise<void> => {
  const { matchKey, ...meta } = req.body ?? {};
  if (!matchKey || typeof matchKey !== 'string') { badRequest(res, 'matchKey is required'); return; }
  if (meta.status !== undefined && !isEnum(meta.status, MATCH_STATUSES)) { badRequest(res, `status musí být ${MATCH_STATUSES.join('|')}`); return; }
  if (meta.priority !== undefined && !isEnum(meta.priority, PRIORITIES)) { badRequest(res, `priority musí být ${PRIORITIES.join('|')}`); return; }
  if (meta.note !== undefined && typeof meta.note !== 'string') { badRequest(res, 'note musí být text.'); return; }
  await saveMatchMeta({ matchKey, ...meta });
  res.json({ success: true });
};

export const dailyReport = async (_req: Request, res: Response): Promise<void> => {
  res.json(await getDailyMetaStats());
};
