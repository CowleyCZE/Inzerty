import { Router } from 'express';
import { pipeline, pipelineBoard, overview, getState, updateState } from '../controllers/deals.controller.js';

const router = Router();

router.get('/pipeline', pipeline);
router.get('/pipeline-board', pipelineBoard);
router.get('/overview', overview);
router.get('/:matchKey/state', getState);
router.post('/:matchKey/state', updateState);

export default router;
