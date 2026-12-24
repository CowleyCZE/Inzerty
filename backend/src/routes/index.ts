/**
 * Main Router - Centrální router pro všechny API endpointy
 */

import { Router } from 'express';
import ollamaRoutes from './ollama.routes.js';
import settingsRoutes from './settings.routes.js';
import scrapingRoutes from './scraping.routes.js';
import matchesRoutes, { compare } from './matches.routes.js';
import logsRoutes from './logs.routes.js';
import databaseRoutes from './database.routes.js';
import matchMetaRoutes from './match-meta.routes.js';
import alertsRoutes from './alerts.routes.js';
import exportRoutes from './export.routes.js';
import followupsRoutes from './followups.routes.js';
import templatesRoutes from './templates.routes.js';
import priorityRoutes from './priority.routes.js';
import fraudRoutes from './fraud.routes.js';
import negotiationRoutes from './negotiation.routes.js';
import meetingRoutes from './meeting.routes.js';
import calendarRoutes from './calendar.routes.js';
import emailRoutes from './email.routes.js';
import dealsRoutes from './deals.routes.js';
import conversationsRoutes from './conversations.routes.js';
import reportsRoutes from './reports.routes.js';
import automationRoutes from './automation.routes.js';
import adsRoutes from './ads.routes.js';
import digestRoutes from './digest.routes.js';
import analyticsRoutes from './analytics.routes.js';
import checkpointsRoutes from './checkpoints.routes.js';
import aiRoutes from './ai.routes.js';
import pricingRoutes from './pricing.routes.js';
import { scrapeAllMulti } from '../controllers/scraping.controller.js';
import jobsRoutes, { eventsRouter } from './jobs.routes.js';

const router = Router();

// Register all routes
router.use('/ollama', ollamaRoutes);
router.use('/settings', settingsRoutes);
router.use('/scrape-all', scrapingRoutes);
router.post('/compare', compare);  // Direct route for compare endpoint
router.use('/matches', matchesRoutes);
router.use('/logs', logsRoutes);
router.use('/database', databaseRoutes);
router.use('/match-meta', matchMetaRoutes);
router.use('/alerts', alertsRoutes);
router.use('/export', exportRoutes);
router.use('/followups', followupsRoutes);
router.use('/templates', templatesRoutes);
router.use('/priority', priorityRoutes);
router.use('/fraud', fraudRoutes);
router.use('/negotiation', negotiationRoutes);
router.use('/meeting', meetingRoutes);
router.use('/meetings', meetingRoutes);
router.use('/calendar', calendarRoutes);
router.use('/email', emailRoutes);
router.use('/deals', dealsRoutes);
router.use('/conversations', conversationsRoutes);
router.use('/reports', reportsRoutes);
router.use('/automation', automationRoutes);
router.use('/ads', adsRoutes);
router.use('/digest', digestRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/checkpoints', checkpointsRoutes);
router.use('/ai', aiRoutes);
router.use('/pricing', pricingRoutes);
router.post('/scrape-all-multi', scrapeAllMulti); // alias pro frontend
router.use('/jobs', jobsRoutes);
router.use('/events', eventsRouter);

export default router;
