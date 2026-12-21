import type { Request, Response } from 'express';
import { getAd, listAds } from '../services/catalog.service.js';
import { badRequest, finiteNumber, parsePagination } from '../utils/validation.js';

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
