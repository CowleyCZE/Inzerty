/**
 * Skutečné odesílání notifikací: Telegram, Discord, e-mail webhook,
 * Google Sheets webhook (Apps Script) a SMTP přes nodemailer.
 * Každý kanál vrací poctivý výsledek; žádný fake úspěch.
 */
import axios from 'axios';
import nodemailer from 'nodemailer';

export interface ChannelResult {
  channel: string;
  ok: boolean;
  status?: number;
  error?: string;
  skipped?: boolean;
}

type HttpPost = (url: string, body: unknown, timeoutMs: number) => Promise<{ status: number; data?: unknown }>;

let httpPost: HttpPost = async (url, body, timeoutMs) => {
  const res = await axios.post(url, body, { timeout: timeoutMs, validateStatus: () => true });
  return { status: res.status, data: res.data };
};

/** Jen pro testy: nahradí HTTP vrstvu mockem. */
export const __setHttpPostForTests = (fn: HttpPost | null): void => {
  httpPost = fn ?? (async (url, body, timeoutMs) => {
    const res = await axios.post(url, body, { timeout: timeoutMs, validateStatus: () => true });
    return { status: res.status, data: res.data };
  });
};

const TIMEOUT = 10000;

const post = async (channel: string, url: string, body: unknown): Promise<ChannelResult> => {
  try {
    const res = await httpPost(url, body, TIMEOUT);
    if (res.status >= 200 && res.status < 300) return { channel, ok: true, status: res.status };
    return { channel, ok: false, status: res.status, error: `HTTP ${res.status}` };
  } catch (error) {
    return { channel, ok: false, error: error instanceof Error ? error.message : 'Neznámá chyba' };
  }
};

export const sendTelegram = async (botToken: string, chatId: string, text: string): Promise<ChannelResult> => {
  if (!botToken || !chatId) return { channel: 'telegram', ok: false, skipped: true, error: 'Telegram není nakonfigurován (token/chatId).' };
  return post('telegram', `https://api.telegram.org/bot${botToken}/sendMessage`, { chat_id: chatId, text });
};

export const sendDiscord = async (webhookUrl: string, text: string): Promise<ChannelResult> => {
  if (!webhookUrl) return { channel: 'discord', ok: false, skipped: true, error: 'Discord webhook není nakonfigurován.' };
  return post('discord', webhookUrl, { content: text.slice(0, 1900) });
};

export const sendEmailWebhook = async (webhookUrl: string, subject: string, text: string): Promise<ChannelResult> => {
  if (!webhookUrl) return { channel: 'email-webhook', ok: false, skipped: true, error: 'E-mail webhook není nakonfigurován.' };
  return post('email-webhook', webhookUrl, { subject, text, source: 'inzerty' });
};

export const sendSheetsWebhook = async (webhookUrl: string, rows: unknown[], sheetName: string): Promise<ChannelResult & { updatedRows?: number }> => {
  if (!webhookUrl) return { channel: 'sheets-webhook', ok: false, skipped: true, error: 'Sheets webhook URL není nakonfigurována.' };
  const result = await post('sheets-webhook', webhookUrl, { sheetName, rows });
  return { ...result, updatedRows: result.ok ? rows.length : 0 };
};

export interface SmtpSettings {
  smtp_host?: string | null; smtp_port?: number | null; smtp_user?: string | null;
  smtp_pass?: string | null; smtp_secure?: number | boolean | null;
  from_email?: string | null; from_name?: string | null; enabled?: number | boolean | null;
}

let transporterFactory: ((settings: SmtpSettings) => { sendMail: (msg: any) => Promise<any> }) | null = null;
export const __setTransporterFactoryForTests = (fn: typeof transporterFactory): void => { transporterFactory = fn; };

export const sendSmtpEmail = async (
  settings: SmtpSettings | null,
  to: string,
  subject: string,
  body: string,
): Promise<ChannelResult> => {
  if (!settings?.enabled) return { channel: 'email', ok: false, skipped: true, error: 'E-mailové notifikace nejsou povolené v nastavení.' };
  if (!settings.smtp_host || !settings.from_email) {
    return { channel: 'email', ok: false, skipped: true, error: 'SMTP není nakonfigurováno (host/from).' };
  }
  try {
    const transporter = transporterFactory
      ? transporterFactory(settings)
      : nodemailer.createTransport({
          host: settings.smtp_host,
          port: Number(settings.smtp_port || 587),
          secure: !!settings.smtp_secure,
          auth: settings.smtp_user ? { user: settings.smtp_user, pass: settings.smtp_pass || '' } : undefined,
          connectionTimeout: TIMEOUT,
          greetingTimeout: TIMEOUT,
          socketTimeout: TIMEOUT,
        });
    await transporter.sendMail({
      from: settings.from_name ? `"${settings.from_name}" <${settings.from_email}>` : settings.from_email,
      to, subject, text: body,
    });
    return { channel: 'email', ok: true };
  } catch (error) {
    return { channel: 'email', ok: false, error: error instanceof Error ? error.message : 'SMTP chyba' };
  }
};

export interface AlertsConfigLike {
  telegramBotToken: string; telegramChatId: string;
  emailWebhookUrl: string; discordWebhookUrl: string; enabled: boolean;
}

/** Odešle text na všechny nakonfigurované kanály; vrátí výsledky per kanál. */
export const sendAlertToAllChannels = async (config: AlertsConfigLike, subject: string, text: string): Promise<ChannelResult[]> => {
  const jobs: Promise<ChannelResult>[] = [];
  if (config.telegramBotToken && config.telegramChatId) jobs.push(sendTelegram(config.telegramBotToken, config.telegramChatId, `${subject}\n${text}`));
  if (config.discordWebhookUrl) jobs.push(sendDiscord(config.discordWebhookUrl, `**${subject}**\n${text}`));
  if (config.emailWebhookUrl) jobs.push(sendEmailWebhook(config.emailWebhookUrl, subject, text));
  if (!jobs.length) {
    return [{ channel: 'none', ok: false, skipped: true, error: 'Žádný alert kanál není nakonfigurován.' }];
  }
  return Promise.all(jobs);
};
