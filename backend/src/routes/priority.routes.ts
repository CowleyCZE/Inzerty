import { Router } from 'express';
import {
  getWeights,
  saveWeights,
  getUserCapacityHandler,
  saveUserCapacityHandler,
  getAutoPrioritization,
  saveAutoPrioritization,
  marketTrends,
  historicalAccuracy,
  dashboard,
  getPriority,
  calculatePriority,
  recalculateAll,
} from '../controllers/priority.controller.js';

const router = Router();

router.get('/weights', getWeights);
router.post('/weights', saveWeights);
router.get('/user-capacity', getUserCapacityHandler);
router.post('/user-capacity', saveUserCapacityHandler);
router.get('/auto-prioritization', getAutoPrioritization);
router.post('/auto-prioritization', saveAutoPrioritization);
router.get('/market-trends', marketTrends);
router.get('/historical-accuracy', historicalAccuracy);
router.get('/dashboard', dashboard);
router.get('/:matchKey', getPriority);
router.post('/calculate', calculatePriority);
router.post('/recalculate-all', recalculateAll);

export default router;
