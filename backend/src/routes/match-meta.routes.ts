import { Router } from 'express';
import { save, dailyReport, list, getOne } from '../controllers/match-meta.controller.js';
const router = Router();
router.get('/', list);
router.post('/', save);
router.get('/reports/daily', dailyReport);
router.get('/:matchKey', getOne);
export default router;
