import type { Request, Response } from 'express';
import {
  generateICal,
  getCalendarEvent,
  getUpcomingCalendarEvents,
  saveCalendarEvent,
  updateCalendarEventStatus,
  deleteCalendarEvent,
  saveMatchMeta,
} from '../database.js';
import { badRequest, isEnum } from '../utils/validation.js';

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
  if (Number.isNaN(Date.parse(payload.startAt))) { badRequest(res, 'startAt musí být platné datum.'); return; }
  payload.icalData = generateICal(payload);
  await saveMatchMeta({ matchKey });
  await saveCalendarEvent(payload);
  res.json({ success: true, event: payload });
};

export const getEvent = async (req: Request, res: Response): Promise<void> => {
  const event = await getCalendarEvent(req.params.matchKey);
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
  const event = await getCalendarEvent(req.params.matchKey);
  if (!event) {
    res.status(404).json({ message: 'Event not found' });
    return;
  }
  const ical = event.ical_data || generateICal({
    matchKey: event.match_key,
    eventType: event.event_type as any,
    title: event.title,
    description: event.description || undefined,
    location: event.location || undefined,
    startAt: event.start_at,
    endAt: event.end_at || undefined,
    reminderMinutes: event.reminder_minutes || 30,
    status: event.status as any,
    icalData: event.ical_data || '',
  });
  res.type('text/calendar').send(ical);
};

export const status = async (req: Request, res: Response): Promise<void> => {
  const statusValue = req.body?.status || 'scheduled';
  if (!isEnum(statusValue, ['scheduled', 'confirmed', 'completed', 'cancelled'] as const)) { badRequest(res, 'Neplatný status události.'); return; }
  await updateCalendarEventStatus(req.params.matchKey, statusValue);
  res.json({ success: true });
};

export const remove = async (req: Request, res: Response): Promise<void> => {
  const existing = await getCalendarEvent(req.params.matchKey);
  if (!existing) { res.status(404).json({ success: false, message: 'Událost nenalezena.' }); return; }
  await deleteCalendarEvent(req.params.matchKey);
  res.json({ success: true });
};

