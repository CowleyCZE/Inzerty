import type { Request, Response } from 'express';
import {
  getAllEmailTemplates,
  getEmailSettings,
  logEmailNotification,
  saveEmailSettings,
  saveEmailTemplate,
} from '../database.js';
import { isMasked, maskSecret } from '../utils/secrets.js';
import { sendSmtpEmail } from '../services/notifications.service.js';

const maskSettings = (row: any) => row ? { ...row, smtp_pass: maskSecret(row.smtp_pass), hasSmtp_pass: Boolean(row.smtp_pass) } : row;

export const getSettings = async (_req: Request, res: Response): Promise<void> => {
  res.json({ settings: maskSettings(await getEmailSettings()) });
};

export const saveSettingsRoute = async (req: Request, res: Response): Promise<void> => {
  const existing: any = await getEmailSettings();
  const incomingPass = req.body?.smtp_pass ?? req.body?.smtpPass;
  const smtpPass = incomingPass === undefined || isMasked(incomingPass) ? (existing?.smtp_pass ?? undefined) : incomingPass;
  const port = Number(req.body?.smtp_port ?? req.body?.smtpPort ?? existing?.smtp_port ?? 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    res.status(400).json({ success: false, message: 'Neplatný SMTP port.' });
    return;
  }
  await saveEmailSettings({
    smtpHost: req.body?.smtp_host ?? req.body?.smtpHost,
    smtpPort: port,
    smtpUser: req.body?.smtp_user ?? req.body?.smtpUser,
    smtpPass,
    smtpSecure: !!(req.body?.smtp_secure ?? req.body?.smtpSecure),
    fromEmail: req.body?.from_email ?? req.body?.fromEmail,
    fromName: req.body?.from_name ?? req.body?.fromName,
    enabled: !!req.body?.enabled,
  });
  res.json({ success: true, settings: maskSettings(await getEmailSettings()) });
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
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipientEmail)) {
    res.status(400).json({ success: false, message: 'Platný recipientEmail je povinný.' });
    return;
  }
  const settings: any = await getEmailSettings();
  const result = await sendSmtpEmail(settings, recipientEmail, subject, body);
  await logEmailNotification(recipientEmail, subject, body, result.ok ? 'sent' : 'failed', result.error);
  if (!result.ok) {
    res.status(result.skipped ? 400 : 502).json({ success: false, sent: false, message: result.error || 'Odeslání e-mailu selhalo.' });
    return;
  }
  res.json({ success: true, sent: true });
};
