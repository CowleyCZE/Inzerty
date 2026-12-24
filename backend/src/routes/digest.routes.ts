import { Router } from 'express';
import { summary } from '../controllers/digest.controller.js';

const router = Router();

router.get('/summary', summary);

export default router;
