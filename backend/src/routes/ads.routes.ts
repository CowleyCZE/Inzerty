import { Router } from 'express';
import { duplicates, get, list, priceHistory } from '../controllers/ads.controller.js';
const router = Router();
router.get('/', list);
// Specifické cesty musí být před /:id, jinak by je pohltil detail inzerátu.
router.get('/price-history', priceHistory);
router.get('/duplicates', duplicates);
router.get('/:id', get);
export default router;
