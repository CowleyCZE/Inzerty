import type { Request, Response } from 'express';
import { getDigestSummary } from '../services/digest.service.js';
import { badRequest, finiteNumber } from '../utils/validation.js';

/** GET /digest/summary?limit=5 — souhrnný digest, jen čtení, nic neodesílá. */
export const summary = async (req: Request, res: Response): Promise<void> => {
  const limit = req.query.limit !== undefined ? finiteNumber(req.query.limit) : undefined;
  if (req.query.limit !== undefined && limit === null) {
    badRequest(res, 'limit musí být číslo.');
    return;
  }
  res.json({ success: true, digest: await getDigestSummary({ limit: limit ?? undefined }) });
};
