import { Router } from 'express';
import {
  analyze,
  analyzeFull,
  flags,
  history,
  report,
  resolve,
  sellerReputation,
  saveThresholdsRoute,
  thresholds,
  watchlistList,
  watchlistAdd,
  watchlistRemove,
} from '../controllers/fraud.controller.js';

const router = Router();

router.post('/analyze-full', analyzeFull);
router.post('/analyze/:matchKey', analyze);
router.get('/flags', flags);
router.post('/resolve/:fraudId', resolve);
router.get('/report', report);
router.get('/history', history);
router.get('/history/:matchKey', history);
router.get('/thresholds', thresholds);
router.post('/thresholds', saveThresholdsRoute);
router.get('/seller-reputation/:sellerId', sellerReputation);
router.get('/watchlist', watchlistList);
router.post('/watchlist', watchlistAdd);
router.delete('/watchlist/:sellerId', watchlistRemove);

export default router;
