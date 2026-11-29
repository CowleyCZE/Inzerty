import type { Request, Response } from 'express';
import { runtimeLogger } from '../utils/logger.js';
import { queryOne, runQuery } from '../utils/index.js';
import { maskConfig, mergeConfig } from '../utils/secrets.js';
import { wsService } from '../websocket.js';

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

const SECRET_FIELDS = ['telegramBotToken', 'emailWebhookUrl', 'discordWebhookUrl'];

export const getConfig = async (_req: Request, res: Response): Promise<void> => {
  res.json({ config: maskConfig(await loadConfig() as unknown as Record<string, unknown>, SECRET_FIELDS) });
};

export const saveConfigRoute = async (req: Request, res: Response): Promise<void> => {
  const config = mergeConfig(
    { ...defaultConfig, ...(await loadConfig()) } as unknown as Record<string, unknown>,
    req.body,
    {
      fields: {
        telegramBotToken: 'string',
        telegramChatId: 'string',
        emailWebhookUrl: 'string',
        discordWebhookUrl: 'string',
        minProfit: 'number',
        minScore: 'number',
        enabled: 'boolean',
        autoSendAfterCompare: 'boolean',
      },
      secrets: SECRET_FIELDS,
    },
  ) as unknown as AlertsConfig;

  const invalidField =
    !isHttpUrl(config.emailWebhookUrl) ? 'emailWebhookUrl'
      : !isHttpUrl(config.discordWebhookUrl) ? 'discordWebhookUrl'
        : '';
  if (invalidField) {
    res.status(400).json({ success: false, message: `Invalid ${invalidField}` });
    return;
  }

  await saveConfig(config);
  res.json({ success: true, config: maskConfig(config as unknown as Record<string, unknown>, SECRET_FIELDS) });
};

export const test = async (_req: Request, res: Response): Promise<void> => {
  const config = await loadConfig();
  wsService.broadcast({
    type: 'match_updated',
    title: 'Testovací alert',
    message: 'Test notifikace z Inzerty backendu',
    timestamp: new Date().toISOString(),
    priority: 'low',
  });
  runtimeLogger.info(`Test alert odeslán (${config.enabled ? 'enabled' : 'disabled'})`);
  res.json({ success: true, message: 'Testovací alert odeslán' });
};

export const notify = async (req: Request, res: Response): Promise<void> => {
  if (!Array.isArray(req.body?.matches)) {
    res.status(400).json({ success: false, message: 'matches musí být pole.' });
    return;
  }
  const config = await loadConfig();
  const matches = req.body.matches;
  const minProfit = Number(req.body?.minProfit ?? config.minProfit);
  const minScore = Number(req.body?.minScore ?? config.minScore);
  if (!Number.isFinite(minProfit) || !Number.isFinite(minScore)) {
    res.status(400).json({ success: false, message: 'minProfit a minScore musí být čísla.' });
    return;
  }
  const topMatches = matches.filter((match: any) => Number(match.arbitrageScore || 0) >= minProfit && Number(match.overallScore || match.realOpportunityScore || 0) >= minScore);

  for (const match of topMatches) {
    wsService.broadcast({
      type: 'match_updated',
      title: 'Vysoká priorita',
      message: `${match.matchKey || match.offer?.title || 'Match'} splňuje alert threshold.`,
      timestamp: new Date().toISOString(),
      priority: 'high',
      data: { match },
    });
  }

  runtimeLogger.success(`Alert notify: ${topMatches.length}/${matches.length} matches`);
  res.json({
    success: true,
    sent: topMatches.length,
    matched: matches.length,
    config: {
      enabled: config.enabled,
      autoSendAfterCompare: config.autoSendAfterCompare,
      minProfit,
      minScore,
    },
  });
};
