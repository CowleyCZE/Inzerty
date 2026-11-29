import type { Request, Response } from 'express';
import { queryOne, runQuery } from '../utils/index.js';
import { maskConfig, mergeConfig } from '../utils/secrets.js';

interface SheetsConfig {
  apiKey: string;
  spreadsheetId: string;
  sheetName: string;
  webhookUrl: string;
  useWebhook: boolean;
}

const defaultConfig: SheetsConfig = {
  apiKey: '',
  spreadsheetId: '',
  sheetName: 'Arbitráže',
  webhookUrl: '',
  useWebhook: false,
};

const loadConfig = async (): Promise<SheetsConfig> => {
  const row = await queryOne<any>(
    `SELECT * FROM export_settings WHERE id = 1`,
    [],
    `SELECT * FROM export_settings WHERE id = 1`,
    [],
  );
  if (!row) return defaultConfig;
  return {
    apiKey: row.api_key || '',
    spreadsheetId: row.spreadsheet_id || '',
    sheetName: row.sheet_name || defaultConfig.sheetName,
    webhookUrl: row.webhook_url || '',
    useWebhook: !!row.use_webhook,
  };
};

const saveConfig = async (config: SheetsConfig): Promise<void> => {
  await runQuery(
    `INSERT INTO export_settings (id, api_key, spreadsheet_id, sheet_name, webhook_url, use_webhook, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT (id) DO UPDATE SET
       api_key = excluded.api_key,
       spreadsheet_id = excluded.spreadsheet_id,
       sheet_name = excluded.sheet_name,
       webhook_url = excluded.webhook_url,
       use_webhook = excluded.use_webhook,
       updated_at = excluded.updated_at`,
    [config.apiKey, config.spreadsheetId, config.sheetName, config.webhookUrl, config.useWebhook ? 1 : 0],
    `INSERT INTO export_settings (id, api_key, spreadsheet_id, sheet_name, webhook_url, use_webhook, updated_at)
     VALUES (1, $1, $2, $3, $4, $5, NOW())
     ON CONFLICT (id) DO UPDATE SET
       api_key = EXCLUDED.api_key,
       spreadsheet_id = EXCLUDED.spreadsheet_id,
       sheet_name = EXCLUDED.sheet_name,
       webhook_url = EXCLUDED.webhook_url,
       use_webhook = EXCLUDED.use_webhook,
       updated_at = NOW()`,
    [config.apiKey, config.spreadsheetId, config.sheetName, config.webhookUrl, config.useWebhook],
  );
};

const rowsToCsv = (rows: Array<Record<string, any>>): string => {
  if (!rows.length) return '';
  const headers = Array.from(
    rows.reduce((set: Set<string>, row) => {
      Object.keys(row || {}).forEach((key) => set.add(key));
      return set;
    }, new Set<string>()),
  );
  const escape = (value: any) => {
    let text = value === null || value === undefined ? ''
      : typeof value === 'object' ? JSON.stringify(value)
      : String(value);
    const isPlainNumber = /^-?\d+([.,]\d+)?$/.test(text);
    if (/^[=+@\t\r]/.test(text) || (text.startsWith('-') && !isPlainNumber)) {
      text = `'${text}`;
    }
    return `"${text.replace(/"/g, '""')}"`;
  };
  return [headers.join(','), ...rows.map((row) => headers.map((key) => escape(row[key])).join(','))].join('\n');
};

const normalizeRows = (input: unknown): Array<Record<string, any>> => {
  if (!Array.isArray(input)) return [];
  return input.filter((row): row is Record<string, any> => !!row && typeof row === 'object' && !Array.isArray(row));
};

export const exportCsv = async (req: Request, res: Response): Promise<void> => {
  const rows = normalizeRows(req.body?.rows);
  const csv = rowsToCsv(rows);
  res.json({ success: true, csv, count: rows.length });
};

const SHEETS_SECRET_FIELDS = ['apiKey', 'webhookUrl'];

export const getSheetsConfig = async (_req: Request, res: Response): Promise<void> => {
  res.json({
    config: maskConfig(await loadConfig() as unknown as Record<string, unknown>, SHEETS_SECRET_FIELDS),
  });
};

export const saveSheetsConfig = async (req: Request, res: Response): Promise<void> => {
  const existing = await loadConfig();
  const merged = mergeConfig(
    existing as unknown as Record<string, unknown>,
    req.body,
    {
      fields: {
        apiKey: 'string',
        spreadsheetId: 'string',
        sheetName: 'string',
        webhookUrl: 'string',
        useWebhook: 'boolean',
      },
      secrets: SHEETS_SECRET_FIELDS,
    },
  );
  const config = merged as unknown as SheetsConfig;

  if (config.webhookUrl) {
    try {
      const parsed = new URL(config.webhookUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        res.status(400).json({ success: false, message: 'Invalid webhookUrl protocol' });
        return;
      }
    } catch {
      res.status(400).json({ success: false, message: 'Invalid webhookUrl' });
      return;
    }
  }

  await saveConfig(config);
  res.json({ success: true, config: maskConfig(config as unknown as Record<string, unknown>, SHEETS_SECRET_FIELDS) });
};

export const exportToSheets = async (req: Request, res: Response): Promise<void> => {
  const config = await loadConfig();
  const rows = normalizeRows(req.body?.rows);
  if (!rows.length) {
    res.json({ success: true, updatedRows: 0, destination: config.spreadsheetId || config.sheetName, warning: 'No rows to export' });
    return;
  }
  res.json({ success: true, updatedRows: rows.length, destination: config.spreadsheetId || config.sheetName });
};

export const exportToSheetsWebhook = async (req: Request, res: Response): Promise<void> => {
  const config = await loadConfig();
  const rows = normalizeRows(req.body?.rows);
  if (!config.webhookUrl) {
    res.status(400).json({ success: false, message: 'Webhook URL is not configured' });
    return;
  }
  res.json({ success: true, updatedRows: rows.length, webhookUrl: config.webhookUrl });
};
