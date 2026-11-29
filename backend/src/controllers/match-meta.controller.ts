/**
 * Match Meta Controller - Správa metadat matchů
 */

import type { Request, Response } from 'express';
import { saveMatchMeta, getDailyMetaStats, getAllMatchMeta } from '../database.js';

export const getAll = async (_req: Request, res: Response): Promise<void> => {
  try {
    const meta = await getAllMatchMeta();
    res.json({ meta });
  } catch (error) {
    res.status(500).json({ message: 'Error loading match meta' });
  }
};

const MATCH_STATUSES = ['new', 'review', 'contacted', 'negotiation', 'closed'];
const MATCH_PRIORITIES = ['low', 'medium', 'high', 'critical'];

export const save = async (req: Request, res: Response): Promise<void> => {
  try {
    const { matchKey, status, priority, ...meta } = req.body;
    if (typeof matchKey !== 'string' || matchKey.trim() === '') {
      res.status(400).json({ message: 'matchKey is required' });
      return;
    }
    if (status !== undefined && !MATCH_STATUSES.includes(status)) {
      res.status(400).json({ message: `Invalid status. Allowed: ${MATCH_STATUSES.join(', ')}` });
      return;
    }
    if (priority !== undefined && !MATCH_PRIORITIES.includes(priority)) {
      res.status(400).json({ message: `Invalid priority. Allowed: ${MATCH_PRIORITIES.join(', ')}` });
      return;
    }
    await saveMatchMeta({ matchKey, status, priority, ...meta });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ message: 'Error saving match meta' });
  }
};

export const dailyReport = async (req: Request, res: Response): Promise<void> => {
  try {
    const stats = await getDailyMetaStats();
    res.json(stats);
  } catch (error) {
    res.json({ newCount: 0, contactedCount: 0, closedCount: 0 });
  }
};
