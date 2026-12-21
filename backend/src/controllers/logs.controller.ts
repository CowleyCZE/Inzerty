/**
 * Logs Controller - Správa runtime logů
 */

import type { Request, Response } from 'express';
import { getRuntimeLogs, clearRuntimeLogs } from '../utils/logger.js';

export const get = (_req: Request, res: Response): void => {
  res.json({ logs: getRuntimeLogs() });
};

export const clear = (req: Request, res: Response): void => {
  if (req.body?.confirm !== 'SMAZAT') {
    res.status(400).json({ success: false, message: 'Mazání logů vyžaduje tělo { "confirm": "SMAZAT" }.' });
    return;
  }
  clearRuntimeLogs();
  res.json({ success: true, message: 'Logy vymazány' });
};
