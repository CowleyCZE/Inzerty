import type { Request, Response } from 'express';
import { generateAIMessage } from '../services/ai.service.js';
import { badRequest, isEnum } from '../utils/validation.js';

export const generateMessage = async (req: Request, res: Response): Promise<void> => {
  const { match, side, channel, previousMessages, userStyle, signature } = req.body ?? {};
  if (!match?.offer?.title || !match?.demand?.title) { badRequest(res, 'match s offer.title a demand.title je povinný.'); return; }
  if (!isEnum(side, ['seller', 'buyer'] as const)) { badRequest(res, 'side musí být seller|buyer.'); return; }
  if (!isEnum(channel ?? 'bazos', ['bazos', 'sms', 'email'] as const)) { badRequest(res, 'channel musí být bazos|sms|email.'); return; }
  const result = await generateAIMessage({
    match, side, channel: channel ?? 'bazos',
    previousMessages: Array.isArray(previousMessages) ? previousMessages.slice(0, 20) : [],
    userStyle: isEnum(userStyle, ['formal', 'friendly', 'direct'] as const) ? userStyle : 'friendly',
  });
  const text = signature && typeof signature === 'string' ? `${result.text}\n\n${signature}` : result.text;
  res.json({ success: true, message: text, text, subject: result.subject, reasoning: result.reasoning, source: result.source ?? 'fallback' });
};
