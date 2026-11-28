/**
 * Followups Routes - API endpointy pro follow-upy
 */

import { Router } from 'express';
import { claim, complete, get, getSummary, sendReminder, snooze } from '../controllers/followups.controller.js';

const router = Router();

router.get('/', get);
router.get('/summary', getSummary);
router.post('/:matchKey/remind', sendReminder);
router.post('/:matchKey/snooze', snooze);
router.post('/:matchKey/claim', claim);
router.post('/:matchKey/complete', complete);

export default router;
