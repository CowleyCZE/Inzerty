import type { Request, Response } from 'express';
import { getConversationHistory, saveConversation, saveMatchMeta } from '../database.js';
import { badRequest, isEnum } from '../utils/validation.js';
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

export const add = async (req: Request, res: Response): Promise<void> => {
  const matchKey = String(req.body?.matchKey || req.params.matchKey || '');
  const message = String(req.body?.message || '').trim();
  const sender = req.body?.sender;
  if (!matchKey || !message) { badRequest(res, 'matchKey a message jsou povinné.'); return; }
  if (!isEnum(sender, ['user', 'counterpart'] as const)) { badRequest(res, 'sender musí být user|counterpart.'); return; }
  const channel = isEnum(req.body?.channel, ['bazos', 'sms', 'email'] as const) ? req.body.channel : 'bazos';
  await saveMatchMeta({ matchKey }); // FK předpoklad
  await saveConversation({ matchKey, message, sender, channel, isAiGenerated: !!req.body?.isAiGenerated });
  res.status(201).json({ success: true, history: await getConversationHistory(matchKey) });
};
