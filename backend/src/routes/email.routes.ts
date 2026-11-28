import { Router } from 'express';
import { getSettings, getTemplates, saveSettingsRoute, saveTemplateRoute, send } from '../controllers/email.controller.js';

const router = Router();

router.get('/settings', getSettings);
router.post('/settings', saveSettingsRoute);
router.get('/templates', getTemplates);
router.post('/templates', saveTemplateRoute);
router.post('/send', send);

export default router;
