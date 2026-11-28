import { Router } from 'express';
import {
  analyzeMessageRoute,
  autoCounter,
  calculate,
  counter,
  getSettings,
  getStats,
  history,
  logs,
  save,
  saveSettingsRoute,
} from '../controllers/negotiation.controller.js';

const router = Router();

router.get('/settings', getSettings);
router.post('/settings', saveSettingsRoute);
router.get('/stats', getStats);
router.post('/calculate', calculate);
router.post('/counter', counter);
router.post('/save', save);
router.get('/history/:matchKey', history);
router.get('/logs', logs);
router.post('/analyze-message', analyzeMessageRoute);
router.post('/auto-counter', autoCounter);

export default router;
