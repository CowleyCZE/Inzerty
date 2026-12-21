/**
 * Autentizace a CORS pro REST API
 *
 * - `API_KEY` (backend/.env): pokud je nastaven, každý požadavek musí mít hlavičku `x-api-key`.
 * - Bez `API_KEY` je API otevřené jen mimo produkci (NODE_ENV !== 'production'),
 *   v produkci server odpoví 503, aby se nenasadilo nechráněné API.
 * - `CORS_ORIGINS`: čárkou oddělený seznam povolených originů (výchozí: lokální Vite).
 */

import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { CorsOptions } from 'cors';

const DEFAULT_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173';

export const safeEqual = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
};

export const getAllowedOrigins = (): string[] =>
  (process.env.CORS_ORIGINS ?? DEFAULT_ORIGINS)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

/** Origin bez hlavičky (curl, server-to-server, supertest) projde; cizí prohlížečový origin ne. */
export const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    if (!origin || getAllowedOrigins().includes(origin)) {
      callback(null, true);
      return;
    }
    callback(null, false);
  },
};

export const requireApiKey = (req: Request, res: Response, next: NextFunction): void => {
  if (req.method === 'OPTIONS') { next(); return; }
  const expected = process.env.API_KEY?.trim();

  if (!expected) {
    if (process.env.NODE_ENV === 'production') {
      res.status(503).json({ success: false, message: 'Server není správně nakonfigurován (chybí API_KEY).' });
      return;
    }
    next();
    return;
  }

  const provided = req.header('x-api-key') ?? '';
  if (!safeEqual(provided, expected)) {
    res.status(401).json({ success: false, message: 'Neplatný nebo chybějící API klíč.' });
    return;
  }
  next();
};
