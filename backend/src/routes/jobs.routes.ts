import { Router } from 'express';
import { cancel, events, get, list, startAutomation, startCompare, startRecalculate, startScrape } from '../controllers/jobs.controller.js';
const router = Router();
router.post('/scrape', startScrape);
router.post('/compare', startCompare);
router.post('/automation', startAutomation);
router.post('/recalculate', startRecalculate);
router.get('/', list);
router.get('/:id', get);
router.post('/:id/cancel', cancel);
export default router;

export const eventsRouter = Router();
eventsRouter.get('/', events);
