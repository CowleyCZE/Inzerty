/**
 * Analytics Controller - Agregovaná analytika obchodů
 */

import type { Request, Response } from 'express';
import { getAnalytics, getAnalyticsByPeriod } from '../database.js';

export const overview = async (_req: Request, res: Response): Promise<void> => {
  try {
    const analytics = await getAnalytics();
    res.json({ success: true, analytics });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Načtení analytiky selhalo.' });
  }
};

export const byPeriod = async (req: Request, res: Response): Promise<void> => {
  try {
    const days = Number(req.params.days);
    if (!Number.isFinite(days) || days <= 0 || days > 3650) {
      res.status(400).json({ success: false, message: 'Neplatný parametr days.' });
      return;
    }
    const deals = await getAnalyticsByPeriod(days);
    res.json({ success: true, deals });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Načtení analytiky za období selhalo.' });
  }
};
