/**
 * Settings Controller - nastavení aplikace perzistentně v app_config.
 * Tajemství se sem neukládají (patří do .env / dedikovaných konfigurací).
 */
import type { Request, Response } from 'express';
import { ollamaManager } from '../utils/ollama-manager.js';
import { getAppConfig, saveAppConfig } from '../database.js';
import { badRequest } from '../utils/validation.js';

const SECRET_KEY = /(pass|password|token|secret|api_?key|webhook|proxy|database_?url|postgres)/i;

export const sanitizeSettings = (value: unknown, depth = 0): unknown => {
  if (depth > 4) return undefined;
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => sanitizeSettings(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // Boolean/číslo/null nemůže nést tajemství (např. příznak useProxy),
      // řetězce a objekty s tajemství-znějícím klíčem se dál zahazují.
      if (SECRET_KEY.test(k) && v !== null && typeof v !== 'boolean' && typeof v !== 'number') continue;
      out[k] = sanitizeSettings(v, depth + 1);
    }
    return out;
  }
  return value;
};

export const get = async (_req: Request, res: Response): Promise<void> => {
  const stored = await getAppConfig<any>('app_settings').catch(() => null);
  if (stored?.ollamaModel && typeof stored.ollamaModel === 'string') ollamaManager.setModel(stored.ollamaModel);
  res.json({
    success: true,
    ollamaUrl: ollamaManager.getBaseUrl(),
    ollamaModel: ollamaManager.getModel(),
    config: stored?.config ?? null,
  });
};

export const applySettings = async (body: any): Promise<any> => {
  const hasModel = typeof body?.ollamaModel === 'string' && body.ollamaModel.trim();
  const hasConfig = body?.config && typeof body.config === 'object';
  if (!hasModel && !hasConfig) throw new Error('ollamaModel nebo config je povinné.');
  const stored = (await getAppConfig<any>('app_settings').catch(() => null)) ?? {};
  if (hasModel) {
    ollamaManager.setModel(body.ollamaModel.trim());
    stored.ollamaModel = ollamaManager.getModel();
  }
  if (hasConfig) stored.config = sanitizeSettings(body.config);
  await saveAppConfig('app_settings', stored);
  return {
    success: true,
    message: hasModel ? `Model Ollama byl uložen: ${ollamaManager.getModel()}` : 'Nastavení uloženo.',
    ollamaModel: ollamaManager.getModel(),
    config: stored.config ?? null,
  };
};

export const save = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json(await applySettings(req.body ?? {}));
  } catch (error) {
    badRequest(res, error instanceof Error ? error.message : 'Neplatné nastavení.');
  }
};
