import type { Request, Response } from 'express';
import { badRequest } from '../utils/validation.js';
import { calculateProfit, getMarketPrice } from '../services/pricing.service.js';

/** Query parametr jako jeden řetězec; opakovaný/objektový parametr je chyba. */
const queryString = (req: Request, name: string): string | undefined => {
  const value = req.query[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`Parametr ${name} musí být jedna hodnota.`);
  return value;
};

/** Query parametr jako číslo; prázdný/nečíselný řetězec je chyba (ne 0). */
const queryNumber = (req: Request, name: string): number | undefined => {
  const raw = queryString(req, name);
  if (raw === undefined) return undefined;
  if (raw.trim() === '' || !Number.isFinite(Number(raw))) {
    throw new Error(`Parametr ${name} musí být číslo.`);
  }
  return Number(raw);
};

export const marketPrice = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await getMarketPrice({
      brand: queryString(req, 'brand') ?? '',
      model: queryString(req, 'model'),
      price: queryNumber(req, 'price'),
    });
    res.json({ success: true, ...result });
  } catch (err) {
    badRequest(res, err instanceof Error ? err.message : 'Neplatné parametry.');
  }
};

export const profitCalculate = async (req: Request, res: Response): Promise<void> => {
  try {
    const buyPrice = queryNumber(req, 'buyPrice');
    const sellPrice = queryNumber(req, 'sellPrice');
    if (buyPrice === undefined || sellPrice === undefined) {
      badRequest(res, 'Parametry buyPrice a sellPrice jsou povinné.');
      return;
    }
    const result = calculateProfit({
      buyPrice,
      sellPrice,
      shippingToMe: queryNumber(req, 'shippingToMe'),
      shippingToBuyer: queryNumber(req, 'shippingToBuyer'),
      codFee: queryNumber(req, 'codFee'),
      otherCosts: queryNumber(req, 'otherCosts'),
    });
    res.json({ success: true, ...result });
  } catch (err) {
    badRequest(res, err instanceof Error ? err.message : 'Neplatné parametry.');
  }
};
