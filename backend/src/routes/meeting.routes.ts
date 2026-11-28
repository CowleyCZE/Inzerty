import { Router } from 'express';
import {
  cancelMeeting,
  completeMeeting,
  feedback,
  feedbackByMatch,
  feedbackStats,
  listMeetings,
  schedule,
  sendReminder,
  suggest,
} from '../controllers/meeting.controller.js';

const router = Router();

router.post('/suggest', suggest);
router.post('/schedule', schedule);
router.get('/list', listMeetings);
router.get('/feedback/:matchKey', feedbackByMatch);
router.get('/feedback-stats', feedbackStats);
router.post('/feedback', feedback);
router.post('/send-reminder', sendReminder);
router.post('/cancel/:matchKey', cancelMeeting);
router.post('/complete/:matchKey', completeMeeting);

export default router;
