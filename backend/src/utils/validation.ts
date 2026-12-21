import type { Response } from 'express';

export const badRequest = (res: Response, message: string): void => {
  res.status(400).json({ success: false, message });
};

export const parsePagination = (query: Record<string, unknown>): { limit: number; offset: number; page: number } => {
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const limit = Math.min(500, Math.max(1, Math.floor(Number(query.limit) || 50)));
  const offset = query.offset !== undefined ? Math.max(0, Math.floor(Number(query.offset) || 0)) : (page - 1) * limit;
  return { limit, offset, page };
};

export const isEnum = <T extends string>(value: unknown, allowed: readonly T[]): value is T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value);

export const finiteNumber = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export const DEAL_STATES = ['new', 'contacted', 'negotiating', 'agreed', 'meeting_scheduled', 'completed', 'cancelled', 'stalled'] as const;
export const MATCH_STATUSES = ['new', 'review', 'contacted', 'negotiation', 'closed', 'waiting'] as const;
export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;

/** Kanonický match_key: offerUrl__demandUrl (fallback id). Jediný formát v celé aplikaci. */
export const canonicalMatchKey = (offer: { url?: string | null; id?: string }, demand: { url?: string | null; id?: string }): string =>
  `${offer.url || offer.id}__${demand.url || demand.id}`;
