import type { Request, Response } from 'express';
import {
  generateICal,
  getCalendarEvent,
  getUpcomingCalendarEvents,
  getFeedbackStats,
  getMeetingFeedback,
  getDealState,
  saveCalendarEvent,
  saveMeetingFeedback,
  scheduleFollowup,
  updateCalendarEventStatus,
} from '../database.js';
import { initDealState, updateDealState } from '../database.js';
import { wsService } from '../websocket.js';

const getCity = (location?: string): string => {
  const value = (location || '').toLowerCase();
  if (value.includes('praha')) return 'Praha';
  if (value.includes('brno')) return 'Brno';
  if (value.includes('ostrava')) return 'Ostrava';
  if (value.includes('plze')) return 'Plzeň';
  return 'Praha';
};

const normalizeLocation = (location?: string): string => (location || '').trim();

export const buildMeetingSuggestions = (offerLocation?: string, demandLocation?: string): Array<any> => {
  const offerCity = getCity(offerLocation);
  const demandCity = getCity(demandLocation);
  const preferredCity = offerCity === demandCity ? offerCity : offerCity;
  const now = new Date();
  const routePreferences = [
    {
      hour: 11,
      place: { name: `Café ${preferredCity}`, address: `${preferredCity}, centrum`, type: 'cafe', safety: 90 },
      score: 96,
    },
    {
      hour: 14,
      place: { name: `Nákupní centrum ${preferredCity}`, address: `${preferredCity}, hlavní třída`, type: 'mall', safety: 84 },
      score: 88,
    },
    {
      hour: 18,
      place: { name: `${preferredCity} Hlavní nádraží`, address: `${preferredCity}`, type: 'station', safety: 72 },
      score: 74,
    },
  ];

  return routePreferences.map((item, idx) => {
    const datetime = new Date(now);
    datetime.setDate(now.getDate() + idx + 1);
    datetime.setHours(item.hour, 0, 0, 0);
    return {
      place: item.place,
      time: {
        datetime: datetime.toISOString(),
        dayPart: item.hour < 12 ? 'morning' : item.hour < 17 ? 'afternoon' : 'evening',
        isWeekend: [0, 6].includes(datetime.getDay()),
      },
      score: item.score - (offerCity === demandCity ? 0 : 4) - ([0, 6].includes(datetime.getDay()) ? 5 : 0),
      reasoning: idx === 0
        ? `Nejvyšší bezpečnost a neutrální prostředí v ${preferredCity}.`
        : idx === 1
          ? 'Dobrá dostupnost, veřejný prostor a dostatek klidu pro kontrolu zboží.'
          : 'Veřejné místo s dopravní dostupností a kratší cestou z obou lokalit.',
    };
  }).sort((a, b) => b.score - a.score);
};

export const suggest = async (req: Request, res: Response): Promise<void> => {
  const suggestions = buildMeetingSuggestions(req.body?.offerLocation, req.body?.demandLocation);
  res.json({
    success: true,
    source: 'template',
    note: 'Šablonové návrhy podle města; Google Places není připojené (vyžaduje API klíč).',
    suggestions,
    context: {
      offerLocation: normalizeLocation(req.body?.offerLocation),
      demandLocation: normalizeLocation(req.body?.demandLocation),
      recommendedCity: suggestions[0]?.place?.name?.replace(/^Café\s+/i, '') || 'Praha',
    },
  });
};

export const schedule = async (req: Request, res: Response): Promise<void> => {
  const matchKey = String(req.body?.matchKey || '');
  const suggestion = req.body?.suggestion;
  if (!matchKey || !suggestion) {
    res.status(400).json({ message: 'matchKey and suggestion are required' });
    return;
  }

  const startAt = suggestion.time?.datetime || new Date().toISOString();
  const endAt = new Date(new Date(startAt).getTime() + 60 * 60 * 1000).toISOString();
  await initDealState(matchKey);
  const event = {
    matchKey,
    eventType: 'meeting' as const,
    title: `Předání - ${suggestion.place?.name || matchKey}`,
    description: suggestion.reasoning || '',
    location: suggestion.place?.address || suggestion.place?.name || '',
    startAt,
    endAt,
    reminderMinutes: 30,
    status: 'confirmed' as const,
    icalData: '',
  };

  event.icalData = generateICal(event);
  await saveCalendarEvent(event);
  await updateDealState(matchKey, 'meeting_scheduled', {
    scheduledAt: startAt,
    location: event.location,
  });

  res.json({
    success: true,
    event,
    dealState: await getDealState(matchKey),
  });
};

export const listMeetings = async (_req: Request, res: Response): Promise<void> => {
  const from = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const to = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const rows = await getUpcomingCalendarEvents(from, to, undefined);
  res.json({
    meetings: rows.map((row) => ({
      id: row.id,
      matchKey: row.match_key,
      place: {
        name: row.title,
        address: row.location || '',
        type: 'public',
      },
      datetime: row.start_at,
      status: row.status,
      reminderSent: row.status === 'confirmed' || row.status === 'completed',
      createdAt: row.created_at,
      endAt: row.end_at,
      reminderMinutes: row.reminder_minutes,
      icalData: row.ical_data,
    })),
  });
};

export const sendReminder = async (req: Request, res: Response): Promise<void> => {
  const matchKey = String(req.body?.matchKey || '');
  if (!matchKey) {
    res.status(400).json({ message: 'matchKey is required' });
    return;
  }
  const event = await getCalendarEvent(matchKey);
  if (event) {
    await updateCalendarEventStatus(matchKey, 'confirmed');
    wsService.broadcast({
      type: 'meeting_reminder',
      title: 'Připomínka schůzky',
      message: `Schůzka pro ${matchKey}`,
      timestamp: new Date().toISOString(),
      priority: 'medium',
      data: { matchKey, meetingTime: event.start_at },
    });
  }
  res.json({ success: true, message: 'Reminder sent', event });
};

export const cancelMeeting = async (req: Request, res: Response): Promise<void> => {
  await initDealState(req.params.matchKey);
  await updateCalendarEventStatus(req.params.matchKey, 'cancelled');
  await updateDealState(req.params.matchKey, 'cancelled');
  res.json({ success: true, event: await getCalendarEvent(req.params.matchKey), dealState: await getDealState(req.params.matchKey) });
};

export const completeMeeting = async (req: Request, res: Response): Promise<void> => {
  await initDealState(req.params.matchKey);
  await updateCalendarEventStatus(req.params.matchKey, 'completed');
  await updateDealState(req.params.matchKey, 'completed');
  res.json({ success: true, event: await getCalendarEvent(req.params.matchKey), dealState: await getDealState(req.params.matchKey) });
};

export const feedback = async (req: Request, res: Response): Promise<void> => {
  const matchKey = String(req.body?.match_key || req.body?.matchKey || '');
  const rating = Number(req.body?.rating || 5);
  const feedbackText = String(req.body?.comments || req.body?.feedbackText || '');
  const wouldMeetAgain = !!(req.body?.would_meet_again ?? req.body?.wouldMeetAgain ?? true);
  if (!matchKey) {
    res.status(400).json({ message: 'match_key is required' });
    return;
  }

  await saveMeetingFeedback({
    matchKey,
    rating,
    feedbackText,
    wouldMeetAgain,
  });
  await initDealState(matchKey);
  if (wouldMeetAgain) {
    await scheduleFollowup({
      matchKey,
      scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      templateType: rating >= 4 ? 'gentle_reminder' : 'final_check',
      channel: 'email',
      isAiGenerated: true,
    });
  }
  await updateDealState(matchKey, rating >= 4 ? 'completed' : 'stalled');
  res.json({ success: true, feedback: await getMeetingFeedback(matchKey), dealState: await getDealState(matchKey) });
};

export const feedbackByMatch = async (req: Request, res: Response): Promise<void> => {
  const row = await getMeetingFeedback(req.params.matchKey);
  res.json({ feedback: row });
};

export const feedbackStats = async (_req: Request, res: Response): Promise<void> => {
  res.json({ stats: await getFeedbackStats() });
};
