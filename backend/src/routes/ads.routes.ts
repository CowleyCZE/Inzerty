import { Router } from 'express';
import { get, list } from '../controllers/ads.controller.js';
const router = Router();
router.get('/', list);
router.get('/:id', get);
export default router;
