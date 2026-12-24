import type { Request, Response } from 'express';
import { getAd, getAdPriceHistory, listAds, listDuplicateAds } from '../services/catalog.service.js';
import { badRequest, finiteNumber, isEnum, parsePagination } from '../utils/validation.js';

export const list = async (req: Request, res: Response): Promise<void> => {
  const { limit, offset, page } = parsePagination(req.query as any);
  const minPrice = req.query.minPrice !== undefined ? finiteNumber(req.query.minPrice) : undefined;
  const maxPrice = req.query.maxPrice !== undefined ? finiteNumber(req.query.maxPrice) : undefined;
  if ((req.query.minPrice !== undefined && minPrice === null) || (req.query.maxPrice !== undefined && maxPrice === null)) {
    badRequest(res, 'minPrice/maxPrice musí být čísla.');
    return;
  }
  const { ads, total } = await listAds({
    brand: typeof req.query.brand === 'string' ? req.query.brand : undefined,
    adType: typeof req.query.adType === 'string' ? req.query.adType : (typeof req.query.type === 'string' ? req.query.type : undefined),
    source: typeof req.query.source === 'string' ? req.query.source : undefined,
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
    location: typeof req.query.location === 'string' ? req.query.location : undefined,
    minPrice: minPrice ?? undefined, maxPrice: maxPrice ?? undefined,
    limit, offset, sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
  });
  res.json({ success: true, ads, total, page, limit });
};

export const get = async (req: Request, res: Response): Promise<void> => {
  const ad = await getAd(decodeURIComponent(String(req.params.id)));
  if (!ad) { res.status(404).json({ success: false, message: 'Inzerát nenalezen.' }); return; }
  const { embedding, ...rest } = ad;
  res.json({ success: true, ad: rest });
};

/** Strop limitu pro historii cen a duplicity (shodný s MCP stránkováním). */
const MAX_LIMIT = 200;

const parseLimitOffset = (req: Request, res: Response): { limit: number; offset: number } | null => {
  if (req.query.limit !== undefined && finiteNumber(req.query.limit) === null) {
    badRequest(res, 'limit musí být číslo.');
    return null;
  }
  if (req.query.offset !== undefined && finiteNumber(req.query.offset) === null) {
    badRequest(res, 'offset musí být číslo.');
    return null;
  }
  const { limit, offset } = parsePagination(req.query as any);
  return { limit: Math.min(limit, MAX_LIMIT), offset };
};

/**
 * GET /ads/price-history?id=…|url=…&limit=…
 * Historie cen jednoho inzerátu od nejnovějšího záznamu.
 */
export const priceHistory = async (req: Request, res: Response): Promise<void> => {
  const id = typeof req.query.id === 'string' && req.query.id ? req.query.id : undefined;
  const url = typeof req.query.url === 'string' && req.query.url ? req.query.url : undefined;
  if (!id && !url) { badRequest(res, 'Zadejte id nebo url inzerátu.'); return; }
  if (id && url) { badRequest(res, 'Zadejte buď id, nebo url, ne obojí.'); return; }
  const paging = parseLimitOffset(req, res);
  if (!paging) return;
  const result = await getAdPriceHistory({ id, url, limit: paging.limit });
  if (!result) { res.status(404).json({ success: false, message: 'Inzerát nenalezen.' }); return; }
  res.json({ success: true, ...result });
};

/**
 * GET /ads/duplicates?adType=nabidka|poptavka&limit=…&offset=…
 * Skupiny pravděpodobně duplicitních inzerátů (stejný normalizovaný
 * titulek a cena, různé URL).
 */
export const duplicates = async (req: Request, res: Response): Promise<void> => {
  const adType = typeof req.query.adType === 'string' && req.query.adType ? req.query.adType : undefined;
  if (adType !== undefined && !isEnum(adType, ['nabidka', 'poptavka'] as const)) {
    badRequest(res, 'adType musí být nabidka nebo poptavka.');
    return;
  }
  const paging = parseLimitOffset(req, res);
  if (!paging) return;
  const result = await listDuplicateAds({ adType, limit: paging.limit, offset: paging.offset });
  res.json({ success: true, ...result });
};
