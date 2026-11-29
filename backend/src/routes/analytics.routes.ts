/**
 * Analytics Routes - API endpointy pro analytiku
 */

import { Router } from 'express';
import { overview, byPeriod } from '../controllers/analytics.controller.js';

const router = Router();

router.get('/', overview);
router.get('/period/:days', byPeriod);

export default router;
