import type { Request, Response } from 'express';
import { runtimeLogger } from '../utils/logger.js';
import { queryOne, runQuery } from '../utils/index.js';
import { wsService } from '../websocket.js';
import { maskConfig, mergeConfig } from '../utils/secrets.js';
import { sendAlertToAllChannels } from '../services/notifications.service.js';

const ALERT_SECRETS = ['telegramBotToken', 'emailWebhookUrl', 'discordWebhookUrl'];
const ALERT_SPEC = {
  fields: { telegramBotToken: 'string', telegramChatId: 'string', emailWebhookUrl: 'string', discordWebhookUrl: 'string', minProfit: 'number', minScore: 'number', enabled: 'boolean', autoSendAfterCompare: 'boolean' } as const,
  secrets: ALERT_SECRETS,
};
export const loadAlertsConfig = async (): Promise<AlertsConfig> => loadConfig();

interface AlertsConfig {
  telegramBotToken: string;
  telegramChatId: string;
  emailWebhookUrl: string;
  discordWebhookUrl: string;
  minProfit: number;
  minScore: number;
  enabled: boolean;
  autoSendAfterCompare: boolean;
}

const defaultConfig: AlertsConfig = {
  telegramBotToken: '',
  telegramChatId: '',
  emailWebhookUrl: '',
  discordWebhookUrl: '',
  minProfit: 1500,
  minScore: 70,
  enabled: false,
  autoSendAfterCompare: true,
};

const isHttpUrl = (value: string): boolean => {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const loadConfig = async (): Promise<AlertsConfig> => {
  const row = await queryOne<any>(
    `SELECT * FROM alert_settings WHERE id = 1`,
    [],
    `SELECT * FROM alert_settings WHERE id = 1`,
    [],
  );
  if (!row) return defaultConfig;
  return {
    telegramBotToken: row.telegram_bot_token || '',
    telegramChatId: row.telegram_chat_id || '',
    emailWebhookUrl: row.email_webhook_url || '',
    discordWebhookUrl: row.discord_webhook_url || '',
    minProfit: Number(row.min_profit ?? defaultConfig.minProfit),
    minScore: Number(row.min_score ?? defaultConfig.minScore),
    enabled: !!row.enabled,
    autoSendAfterCompare: !!row.auto_send_after_compare,
  };
};

const saveConfig = async (config: AlertsConfig): Promise<void> => {
  await runQuery(
    `INSERT INTO alert_settings (id, telegram_bot_token, telegram_chat_id, email_webhook_url, discord_webhook_url, min_profit, min_score, enabled, auto_send_after_compare, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT (id) DO UPDATE SET
       telegram_bot_token = excluded.telegram_bot_token,
       telegram_chat_id = excluded.telegram_chat_id,
       email_webhook_url = excluded.email_webhook_url,
       discord_webhook_url = excluded.discord_webhook_url,
       min_profit = excluded.min_profit,
       min_score = excluded.min_score,
       enabled = excluded.enabled,
       auto_send_after_compare = excluded.auto_send_after_compare,
       updated_at = excluded.updated_at`,
    [
      config.telegramBotToken,
      config.telegramChatId,
      config.emailWebhookUrl,
      config.discordWebhookUrl,
      config.minProfit,
      config.minScore,
      config.enabled ? 1 : 0,
      config.autoSendAfterCompare ? 1 : 0,
    ],
    `INSERT INTO alert_settings (id, telegram_bot_token, telegram_chat_id, email_webhook_url, discord_webhook_url, min_profit, min_score, enabled, auto_send_after_compare, updated_at)
     VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, NOW())
     ON CONFLICT (id) DO UPDATE SET
       telegram_bot_token = EXCLUDED.telegram_bot_token,
       telegram_chat_id = EXCLUDED.telegram_chat_id,
       email_webhook_url = EXCLUDED.email_webhook_url,
       discord_webhook_url = EXCLUDED.discord_webhook_url,
       min_profit = EXCLUDED.min_profit,
       min_score = EXCLUDED.min_score,
       enabled = EXCLUDED.enabled,
       auto_send_after_compare = EXCLUDED.auto_send_after_compare,
       updated_at = NOW()`,
    [
      config.telegramBotToken,
      config.telegramChatId,
      config.emailWebhookUrl,
      config.discordWebhookUrl,
      config.minProfit,
      config.minScore,
      config.enabled,
      config.autoSendAfterCompare,
    ],
  );
};

export const getConfig = async (_req: Request, res: Response): Promise<void> => {
  res.json({ config: maskConfig(await loadConfig() as unknown as Record<string, unknown>, ALERT_SECRETS) });
};

export const saveConfigRoute = async (req: Request, res: Response): Promise<void> => {
  const existing = await loadConfig();
  const config = mergeConfig(existing as unknown as Record<string, unknown>, req.body, ALERT_SPEC as any) as unknown as AlertsConfig;
  if (!Number.isFinite(config.minProfit) || !Number.isFinite(config.minScore) || config.minScore < 0 || config.minScore > 100) {
    res.status(400).json({ success: false, message: 'Neplatné prahy minProfit/minScore.' });
    return;
  }
  const invalidField =
    !isHttpUrl(config.emailWebhookUrl) ? 'emailWebhookUrl'
      : !isHttpUrl(config.discordWebhookUrl) ? 'discordWebhookUrl'
        : '';
  if (invalidField) {
    res.status(400).json({ success: false, message: `Invalid ${invalidField}` });
    return;
  }
  await saveConfig(config);
  res.json({ success: true, config: maskConfig(config as unknown as Record<string, unknown>, ALERT_SECRETS) });
};

export const test = async (_req: Request, res: Response): Promise<void> => {
  const config = await loadConfig();
  const results = await sendAlertToAllChannels(config, 'Testovací alert Inzerty', 'Test notifikace z Inzerty backendu');
  const sent = results.filter((r) => r.ok).length;
  wsService.broadcast({
    type: 'match_updated', title: 'Testovací alert', message: 'Test notifikace z Inzerty backendu',
    timestamp: new Date().toISOString(), priority: 'low',
  });
  runtimeLogger.info(`Test alert: odesláno na ${sent}/${results.length} kanálů`);
  if (sent === 0) {
    res.status(502).json({ success: false, message: 'Testovací alert se nepodařilo odeslat na žádný kanál.', results });
    return;
  }
  res.json({ success: true, message: 'Testovací alert odeslán', results });
};

export const notify = async (req: Request, res: Response): Promise<void> => {
  const config = await loadConfig();
  if (!Array.isArray(req.body?.matches)) {
    res.status(400).json({ success: false, message: 'matches musí být pole.' });
    return;
  }
  const matches = req.body.matches;
  const minProfit = Number(req.body?.minProfit ?? config.minProfit);
  const minScore = Number(req.body?.minScore ?? config.minScore);
  const topMatches = matches.filter((match: any) => Number(match.arbitrageScore || 0) >= minProfit && Number(match.overallScore || match.realOpportunityScore || 0) >= minScore);

  for (const match of topMatches) {
    wsService.broadcast({
      type: 'match_updated', title: 'Vysoká priorita',
      message: `${match.matchKey || match.offer?.title || 'Match'} splňuje alert threshold.`,
      timestamp: new Date().toISOString(), priority: 'high', data: { match },
    });
  }

  let results: Awaited<ReturnType<typeof sendAlertToAllChannels>> = [];
  if (topMatches.length > 0) {
    const lines = topMatches.slice(0, 10).map((m: any) =>
      `• ${m.offer?.title || m.matchKey || 'Match'} → zisk ${Math.round(Number(m.arbitrageScore || 0))} Kč${m.offer?.url ? ` (${m.offer.url})` : ''}`);
    results = await sendAlertToAllChannels(config, `Inzerty: ${topMatches.length} TOP příležitostí`, lines.join('\n'));
  }
  const channelsSent = results.filter((r) => r.ok).length;
  runtimeLogger.success(`Alert notify: ${topMatches.length}/${matches.length} matches, kanály ${channelsSent}/${results.length}`);
  res.json({
    success: topMatches.length === 0 || channelsSent > 0,
    sent: topMatches.length,
    matched: matches.length,
    channels: results,
    config: { enabled: config.enabled, autoSendAfterCompare: config.autoSendAfterCompare, minProfit, minScore },
  });
};
