import type { Request, Response } from 'express';
import { cancelJob, getJob, JobConflictError, listEvents, listJobs, startJob } from '../services/jobs.service.js';
import { scrapeAllBrands } from '../services/scraping.service.js';
import { findMatches } from '../services/matching.service.js';
import { runScrapeMulti } from './scraping.controller.js';
import { runAutomationPipeline } from './automation.controller.js';
import { recalculateAllPriorities } from './priority.controller.js';
import { badRequest, isEnum, parsePagination } from '../utils/validation.js';

const start = async (res: Response, type: Parameters<typeof startJob>[0], body: any, runner: Parameters<typeof startJob>[2]): Promise<void> => {
  try {
    const jobId = await startJob(type, body, runner);
    res.status(202).json({ success: true, jobId, status: 'queued' });
  } catch (error) {
    if (error instanceof JobConflictError) {
      res.status(409).json({ success: false, message: error.message });
      return;
    }
    throw error;
  }
};

export const startScrape = async (req: Request, res: Response): Promise<void> => {
  const body = req.body ?? {};
  const multi = Array.isArray(body.enabledPlatforms) && (body.enabledPlatforms.length > 1 || body.enabledPlatforms[0] !== 'bazos_cz');
  if (!multi && !body.selectors) { badRequest(res, 'Chybí povinná konfigurace (selectors).'); return; }
  await start(res, 'scrape', body, async (ctx) => {
    await ctx.progress(5, 'Scrapování spuštěno…');
    const result = multi
      ? await runScrapeMulti(body, ctx.progress, ctx.isCancelled)
      : await scrapeAllBrands(body.selectors, {
          ...(body.scrapingOptions || {}),
          fullRescan: body.fullRescan === true || body.scrapingOptions?.fullRescan === true,
        });
    await ctx.progress(95, 'Scrapování dokončeno.');
    return result;
  });
};

export const startCompare = async (req: Request, res: Response): Promise<void> => {
  const body = req.body ?? {};
  await start(res, 'compare', body, async (ctx) => {
    await ctx.progress(5, 'Porovnávání spuštěno…');
    const result = await findMatches({
      comparisonMethod: isEnum(body.comparisonMethod, ['auto', 'ollama', 'local-keyword'] as const) ? body.comparisonMethod : 'auto',
      filterRules: body.filterRules || {},
      hideResolved: body.hideResolved !== false,
    });
    await ctx.progress(95, 'Porovnávání dokončeno.');
    return { message: result.message, data: result.data, summary: result.summary };
  });
};

export const startAutomation = async (req: Request, res: Response): Promise<void> => {
  await start(res, 'automation', req.body ?? {}, async (ctx) => {
    await ctx.progress(10, 'Automatizace spuštěna…');
    const result = await runAutomationPipeline(req.body ?? {});
    await ctx.progress(95, 'Automatizace dokončena.');
    return result;
  });
};

export const startRecalculate = async (req: Request, res: Response): Promise<void> => {
  await start(res, 'recalculate', {}, async (ctx) => {
    await ctx.progress(10, 'Přepočet priorit…');
    return recalculateAllPriorities();
  });
};

export const list = async (req: Request, res: Response): Promise<void> => {
  const { limit } = parsePagination(req.query as any);
  res.json({ success: true, jobs: await listJobs(limit) });
};

export const get = async (req: Request, res: Response): Promise<void> => {
  const job = await getJob(String(req.params.id));
  if (!job) { res.status(404).json({ success: false, message: 'Job nenalezen.' }); return; }
  res.json({ success: true, job });
};

export const cancel = async (req: Request, res: Response): Promise<void> => {
  const ok = await cancelJob(String(req.params.id));
  if (!ok) { res.status(409).json({ success: false, message: 'Job nelze zrušit (neexistuje nebo už skončil).' }); return; }
  res.json({ success: true, message: 'Zrušení vyžádáno (kooperativní, mezi kroky).' });
};

export const events = async (req: Request, res: Response): Promise<void> => {
  const after = Math.max(0, Math.floor(Number(req.query.after) || 0));
  const { limit } = parsePagination(req.query as any);
  const rows = await listEvents(after, limit);
  res.json({ success: true, events: rows, cursor: rows.length ? rows[rows.length - 1].id : after });
};
