import { Router } from 'express';
import { daily } from '../controllers/reports.controller.js';

const router = Router();

router.get('/daily', daily);

export default router;
