import type { Request, Response } from 'express';
import {
  generateICal,
  getCalendarEvent,
  getUpcomingCalendarEvents,
  saveCalendarEvent,
  updateCalendarEventStatus,
} from '../database.js';

export const createEvent = async (req: Request, res: Response): Promise<void> => {
  const matchKey = String(req.body?.matchKey || '');
  const event = req.body?.event || req.body;
  if (!matchKey || !event?.startAt) {
    res.status(400).json({ message: 'matchKey and startAt are required' });
    return;
  }

  const payload = {
    matchKey,
    eventType: event.eventType || 'meeting',
    title: event.title || 'Schůzka',
    description: event.description || '',
    location: event.location || '',
    startAt: event.startAt,
    endAt: event.endAt,
    reminderMinutes: Number(event.reminderMinutes || 30),
    status: event.status || 'scheduled',
    icalData: '',
  };
  payload.icalData = generateICal(payload);
  await saveCalendarEvent(payload);
  res.json({ success: true, event: payload });
};

export const getEvent = async (req: Request, res: Response): Promise<void> => {
  const event = await getCalendarEvent(String(req.params.matchKey ?? ''));
  res.json({ event });
};

export const upcoming = async (req: Request, res: Response): Promise<void> => {
  const { from, to, status } = req.query;
  const events = await getUpcomingCalendarEvents(
    typeof from === 'string' ? from : undefined,
    typeof to === 'string' ? to : undefined,
    typeof status === 'string' ? status : undefined,
  );
  res.json({ events });
};

export const exportEvent = async (req: Request, res: Response): Promise<void> => {
  const event = await getCalendarEvent(String(req.params.matchKey ?? ''));
  if (!event) {
    res.status(404).json({ message: 'Event not found' });
    return;
  }
  const ical = event.ical_data || generateICal({
    matchKey: event.match_key,
    eventType: event.event_type as any,
    title: event.title,
    ...(event.description ? { description: event.description } : {}),
    ...(event.location ? { location: event.location } : {}),
    startAt: event.start_at,
    ...(event.end_at ? { endAt: event.end_at } : {}),
    reminderMinutes: event.reminder_minutes || 30,
    status: event.status as any,
    icalData: event.ical_data || '',
  });
  res.type('text/calendar').send(ical);
};

export const status = async (req: Request, res: Response): Promise<void> => {
  await updateCalendarEventStatus(String(req.params.matchKey ?? ''), req.body?.status || 'scheduled');
  res.json({ success: true });
};

