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

export const applyEmailSettings = async (body: any): Promise<{ settings: any } | { error: string }> => {
  const existing: any = await getEmailSettings();
  const incomingPass = body?.smtp_pass ?? body?.smtpPass;
  const smtpPass = incomingPass === undefined || isMasked(incomingPass) ? (existing?.smtp_pass ?? undefined) : incomingPass;
  const port = Number(body?.smtp_port ?? body?.smtpPort ?? existing?.smtp_port ?? 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'Neplatný SMTP port.' };
  await saveEmailSettings({
    smtpHost: body?.smtp_host ?? body?.smtpHost ?? existing?.smtp_host,
    smtpPort: port,
    smtpUser: body?.smtp_user ?? body?.smtpUser ?? existing?.smtp_user,
    smtpPass,
    smtpSecure: body?.smtp_secure ?? body?.smtpSecure ?? !!existing?.smtp_secure,
    fromEmail: body?.from_email ?? body?.fromEmail ?? existing?.from_email,
    fromName: body?.from_name ?? body?.fromName ?? existing?.from_name,
    enabled: body?.enabled ?? !!existing?.enabled,
  });
  return { settings: maskSettings(await getEmailSettings()) };
};

export const saveSettingsRoute = async (req: Request, res: Response): Promise<void> => {
  const result = await applyEmailSettings(req.body);
  if ('error' in result) { res.status(400).json({ success: false, message: result.error }); return; }
  res.json({ success: true, settings: result.settings });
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

export const sendEmailNow = async (recipientEmail: string, subject: string, body: string) => {
  const settings: any = await getEmailSettings();
  const result = await sendSmtpEmail(settings, recipientEmail, subject, body);
  await logEmailNotification(recipientEmail, subject, body, result.ok ? 'sent' : 'failed', result.error);
  return result;
};

export const send = async (req: Request, res: Response): Promise<void> => {
  const recipientEmail = String(req.body?.recipientEmail || req.body?.to || '');
  const subject = String(req.body?.subject || 'Inzerty notification');
  const body = String(req.body?.body || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipientEmail)) {
    res.status(400).json({ success: false, message: 'Platný recipientEmail je povinný.' });
    return;
  }
  const result = await sendEmailNow(recipientEmail, subject, body);
  if (!result.ok) {
    res.status(result.skipped ? 400 : 502).json({ success: false, sent: false, message: result.error || 'Odeslání e-mailu selhalo.' });
    return;
  }
  res.json({ success: true, sent: true });
};
