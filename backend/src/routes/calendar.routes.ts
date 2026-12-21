import { Router } from 'express';
import { createEvent, exportEvent, getEvent, status, upcoming, remove } from '../controllers/calendar.controller.js';

const router = Router();

router.post('/event', createEvent);
router.get('/event/:matchKey', getEvent);
router.get('/upcoming', upcoming);
router.get('/export/:matchKey', exportEvent);
router.post('/event/:matchKey/status', status);
router.delete('/event/:matchKey', remove);

export default router;
