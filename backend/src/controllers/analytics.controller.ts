import type { Request, Response } from 'express';
import { getAnalytics, getAnalyticsByPeriod } from '../database.js';
import { badRequest } from '../utils/validation.js';

export const overview = async (_req: Request, res: Response): Promise<void> => {
  const a = await getAnalytics();
  res.json({
    success: true,
    analytics: a,
    // aliasy pro frontend AnalyticsCharts
    totalDeals: a.total_deals, closedDeals: a.closed_deals,
    avgProfit: a.avg_profit, avgTimeToClose: a.avg_time_to_close,
    totalRevenue: a.total_revenue, avgSuccessRate: a.avg_success_rate,
  });
};

export const period = async (req: Request, res: Response): Promise<void> => {
  const days = Number(req.params.days);
  if (!Number.isInteger(days) || days < 1 || days > 3650) { badRequest(res, 'Období musí být 1–3650 dní.'); return; }
  const rows = await getAnalyticsByPeriod(days);
  res.json({ success: true, days, deals: rows, count: rows.length });
};
