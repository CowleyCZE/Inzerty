import { Router } from 'express';
import { history, add } from '../controllers/conversations.controller.js';
const router = Router();
router.get('/history', history);
router.post('/', add);
router.get('/:matchKey', history);
router.post('/:matchKey', add);
export default router;
