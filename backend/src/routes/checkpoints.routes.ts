import { Router } from 'express';
import { list, reset } from '../controllers/checkpoints.controller.js';
const router = Router();
router.get('/', list);
router.post('/reset', reset);
export default router;
