import { Router } from 'express';
import { runAll } from '../controllers/automation.controller.js';

const router = Router();

router.post('/run-all', runAll);

export default router;
