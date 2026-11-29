import type { Request, Response } from 'express';
import {
  getAllEmailTemplates,
  getEmailSettings,
  logEmailNotification,
  saveEmailSettings,
  saveEmailTemplate,
} from '../database.js';
import { maskSecret, isMasked } from '../utils/secrets.js';

const maskSmtpPass = (settings: Record<string, any> | null): Record<string, any> | null => {
  if (!settings) return settings;
  const pass = settings.smtp_pass ?? settings.smtpPass;
  const masked = { ...settings };
  if (settings.smtp_pass !== undefined) masked.smtp_pass = maskSecret(pass);
  if (settings.smtpPass !== undefined) masked.smtpPass = maskSecret(pass);
  return masked;
};

export const getSettings = async (_req: Request, res: Response): Promise<void> => {
  res.json({ settings: maskSmtpPass(await getEmailSettings() as unknown as Record<string, any> | null) });
};

export const saveSettingsRoute = async (req: Request, res: Response): Promise<void> => {
  const existing = await getEmailSettings();
  const providedPass = req.body?.smtp_pass ?? req.body?.smtpPass;
  await saveEmailSettings({
    smtpHost: req.body?.smtp_host ?? req.body?.smtpHost,
    smtpPort: Number(req.body?.smtp_port ?? req.body?.smtpPort ?? 587),
    smtpUser: req.body?.smtp_user ?? req.body?.smtpUser,
    smtpPass: isMasked(providedPass) || !providedPass ? existing?.smtp_pass : providedPass,
    smtpSecure: !!(req.body?.smtp_secure ?? req.body?.smtpSecure),
    fromEmail: req.body?.from_email ?? req.body?.fromEmail,
    fromName: req.body?.from_name ?? req.body?.fromName,
    enabled: !!req.body?.enabled,
  });
  res.json({ success: true, settings: maskSmtpPass(await getEmailSettings() as unknown as Record<string, any> | null) });
};

export const getTemplates = async (_req: Request, res: Response): Promise<void> => {
  res.json({ templates: await getAllEmailTemplates() });
};

export const saveTemplateRoute = async (req: Request, res: Response): Promise<void> => {
  await saveEmailTemplate({
    name: String(req.body?.name || 'default'),
    subject: String(req.body?.subject || ''),
    body: String(req.body?.body || ''),
  });
  res.json({ success: true });
};

export const send = async (req: Request, res: Response): Promise<void> => {
  const recipientEmail = String(req.body?.recipientEmail || req.body?.to || '');
  const subject = String(req.body?.subject || 'Inzerty notification');
  const body = String(req.body?.body || '');
  if (!recipientEmail) {
    res.status(400).json({ message: 'recipientEmail is required' });
    return;
  }

  await logEmailNotification(recipientEmail, subject, body, 'sent');
  res.json({ success: true, sent: true });
};

