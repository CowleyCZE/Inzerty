import { Router } from 'express';
import { history } from '../controllers/conversations.controller.js';

const router = Router();

router.get('/history', history);
router.get('/:matchKey', history);

export default router;
