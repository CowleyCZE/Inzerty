import type { Request, Response } from 'express';
import { queryOne, runQuery } from '../utils/index.js';
import { maskConfig, mergeConfig } from '../utils/secrets.js';
import { sendSheetsWebhook } from '../services/notifications.service.js';

const SHEETS_SECRETS = ['apiKey', 'webhookUrl'];
export const loadSheetsConfig = async (): Promise<SheetsConfig> => loadConfig();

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

export const rowsToCsv = (rows: Array<Record<string, any>>): string => {
  if (!rows.length) return '';
  const headers = Array.from(
    rows.reduce<Set<string>>((set, row) => {
      Object.keys(row || {}).forEach((key) => set.add(key));
      return set;
    }, new Set<string>()),
  );
  const escape = (value: any) => {
    let text = value === null || value === undefined ? '' : String(value);
    // CSV/formula injection: hodnoty začínající = + - @ (i po mezerách) prefixovat apostrofem.
    if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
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

export const getSheetsConfig = async (_req: Request, res: Response): Promise<void> => {
  res.json({ config: maskConfig(await loadConfig() as unknown as Record<string, unknown>, SHEETS_SECRETS) });
};

export const applySheetsConfig = async (input: any): Promise<{ config: any } | { error: string }> => {
  const existing = await loadConfig();
  const body = { ...(input ?? {}) };
  if (body.spreadsheetId === undefined && body.spreadsheet_id !== undefined) body.spreadsheetId = body.spreadsheet_id;
  if (body.sheetName === undefined && body.sheet_name !== undefined) body.sheetName = body.sheet_name;
  if (body.webhookUrl === undefined && body.webhook_url !== undefined) body.webhookUrl = body.webhook_url;
  if (body.useWebhook === undefined && body.use_webhook !== undefined) body.useWebhook = body.use_webhook;
  const config = mergeConfig(existing as unknown as Record<string, unknown>, body, {
    fields: { apiKey: 'string', spreadsheetId: 'string', sheetName: 'string', webhookUrl: 'string', useWebhook: 'boolean' },
    secrets: SHEETS_SECRETS,
  } as any) as unknown as SheetsConfig;
  if (config.webhookUrl) {
    try {
      const parsed = new URL(config.webhookUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) return { error: 'Invalid webhookUrl protocol' };
    } catch {
      return { error: 'Invalid webhookUrl' };
    }
  }
  await saveConfig(config);
  return { config: maskConfig(config as unknown as Record<string, unknown>, SHEETS_SECRETS) };
};

export const saveSheetsConfig = async (req: Request, res: Response): Promise<void> => {
  const result = await applySheetsConfig(req.body);
  if ('error' in result) { res.status(400).json({ success: false, message: result.error }); return; }
  res.json({ success: true, config: result.config });
};

/** Export řádků přes Apps Script webhook; bez webhooku poctivě hlásí nedostupnost přímého Sheets API. */
export const exportRowsToSheets = async (rows: Array<Record<string, any>>): Promise<any> => {
  const config = await loadConfig();
  if (!rows.length) return { success: true, updatedRows: 0, warning: 'No rows to export' };
  if (config.useWebhook && config.webhookUrl) {
    const result = await sendSheetsWebhook(config.webhookUrl, rows, config.sheetName);
    if (!result.ok) throw new Error(`Sheets webhook selhal: ${result.error || 'neznámá chyba'}`);
    return { success: true, updatedRows: result.updatedRows, via: 'webhook' };
  }
  throw new Error('Přímý export do Google Sheets API není dostupný (vyžaduje OAuth účet). Použijte Apps Script webhook (useWebhook + webhookUrl).');
};

export const exportToSheets = async (req: Request, res: Response): Promise<void> => {
  const config = await loadConfig();
  const rows = normalizeRows(req.body?.rows);
  if (!rows.length) {
    res.json({ success: true, updatedRows: 0, warning: 'No rows to export' });
    return;
  }
  if (config.useWebhook && config.webhookUrl) {
    const result = await sendSheetsWebhook(config.webhookUrl, rows, config.sheetName);
    if (!result.ok) {
      res.status(502).json({ success: false, message: `Sheets webhook selhal: ${result.error || 'neznámá chyba'}`, updatedRows: 0 });
      return;
    }
    res.json({ success: true, updatedRows: result.updatedRows, via: 'webhook' });
    return;
  }
  // Přímé Google Sheets API vyžaduje OAuth účet Cowleyho — explicitně nedostupné, ne fake úspěch.
  res.status(501).json({
    success: false,
    message: 'Přímý export do Google Sheets API není dostupný (vyžaduje OAuth účet). Použijte Apps Script webhook (useWebhook + webhookUrl).',
    updatedRows: 0,
  });
};

export const exportToSheetsWebhook = async (req: Request, res: Response): Promise<void> => {
  const config = await loadConfig();
  const rows = normalizeRows(req.body?.rows);
  if (!config.webhookUrl) {
    res.status(400).json({ success: false, message: 'Webhook URL is not configured' });
    return;
  }
  const result = await sendSheetsWebhook(config.webhookUrl, rows, config.sheetName);
  if (!result.ok) {
    res.status(502).json({ success: false, message: `Sheets webhook selhal: ${result.error || 'neznámá chyba'}`, updatedRows: 0 });
    return;
  }
  res.json({ success: true, updatedRows: result.updatedRows });
};
