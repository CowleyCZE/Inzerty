import { Router } from 'express';
import { marketPrice, profitCalculate } from '../controllers/pricing.controller.js';
const router = Router();
// Čisté čtení/výpočet (MCP třída R): GET s query parametry, nic neukládá.
router.get('/market-price', marketPrice);
router.get('/profit-calculate', profitCalculate);
export default router;
