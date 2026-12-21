/**
 * Templates Controller - šablony zpráv perzistentně v DB (message_templates)
 */
import type { Request, Response } from 'express';
import { getAllMessageTemplates, saveMessageTemplate } from '../database.js';
import { badRequest, isEnum } from '../utils/validation.js';

export const getMessages = async (_req: Request, res: Response): Promise<void> => {
  const rows = await getAllMessageTemplates();
  const templates: Record<string, string> = {};
  for (const row of rows as any[]) templates[`${row.channel}_${row.side}`] = row.body;
  res.json({ success: true, templates, rows });
};

export const saveMessages = async (req: Request, res: Response): Promise<void> => {
  const { channel, side, template, name, subject } = req.body ?? {};
  if (!isEnum(channel, ['bazos', 'sms', 'email'] as const) || !isEnum(side, ['seller', 'buyer'] as const) || typeof template !== 'string' || !template.trim()) {
    badRequest(res, 'channel (bazos|sms|email), side (seller|buyer) a template jsou povinné.');
    return;
  }
  await saveMessageTemplate({
    name: typeof name === 'string' && name ? name : 'default',
    channel, side, subject: typeof subject === 'string' ? subject : undefined,
    body: template, isDefault: true,
  } as any);
  res.json({ success: true, template });
};
