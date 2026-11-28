import type { Request, Response } from 'express';
import { getConversationHistory } from '../database.js';
import { queryAll } from '../utils/index.js';

export const history = async (req: Request, res: Response): Promise<void> => {
  const matchKey = typeof req.query.matchKey === 'string'
    ? req.query.matchKey
    : typeof req.params.matchKey === 'string'
      ? req.params.matchKey
      : undefined;
  if (matchKey) {
    res.json({ history: await getConversationHistory(matchKey) });
    return;
  }

  const all = await queryAll<any>(
    `SELECT * FROM conversations ORDER BY sent_at DESC LIMIT 100`,
    [],
    `SELECT * FROM conversations ORDER BY sent_at DESC LIMIT 100`,
    [],
  );
  res.json({ history: all });
};
