import { Router } from 'express';
import { overview, period } from '../controllers/analytics.controller.js';
const router = Router();
router.get('/', overview);
router.get('/period/:days', period);
export default router;
