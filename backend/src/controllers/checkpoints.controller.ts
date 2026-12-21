import type { Request, Response } from 'express';
import { clearAllCheckpoints, deleteCheckpoint, getAllCheckpoints } from '../database.js';
import { badRequest } from '../utils/validation.js';

export const list = async (_req: Request, res: Response): Promise<void> => {
  res.json({ success: true, checkpoints: await getAllCheckpoints() });
};

export const reset = async (req: Request, res: Response): Promise<void> => {
  if (req.body?.confirm !== 'SMAZAT') { badRequest(res, 'Reset checkpointů vyžaduje { "confirm": "SMAZAT" }.'); return; }
  const { brand, adType } = req.body ?? {};
  if (brand && adType) await deleteCheckpoint(String(brand), String(adType));
  else await clearAllCheckpoints();
  res.json({ success: true });
};
