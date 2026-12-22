import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../database.js';
import { wsService } from '../websocket.js';
import {
  buildMeetingSuggestions,
  cancelMeeting,
  completeMeeting,
  feedback,
  schedule,
  sendReminder,
  suggest,
} from './meeting.controller.js';

vi.mock('../database.js', () => ({
  generateICal: vi.fn(() => 'BEGIN:VCALENDAR\r\nEND:VCALENDAR'),
  getCalendarEvent: vi.fn(async () => null),
  getUpcomingCalendarEvents: vi.fn(async () => []),
  getFeedbackStats: vi.fn(async () => ({})),
  getMeetingFeedback: vi.fn(async () => null),
  getDealState: vi.fn(async () => ({ state: 'meeting_scheduled' })),
  saveCalendarEvent: vi.fn(async () => undefined),
  saveMeetingFeedback: vi.fn(async () => undefined),
  scheduleFollowup: vi.fn(async () => undefined),
  updateCalendarEventStatus: vi.fn(async () => undefined),
  initDealState: vi.fn(async () => undefined),
  updateDealState: vi.fn(async () => undefined),
}));

vi.mock('../websocket.js', () => ({
  wsService: { broadcast: vi.fn() },
}));

const mockRes = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = vi.fn((code: number) => { res.statusCode = code; return res; });
  res.json = vi.fn((body: unknown) => { res.body = body; return res; });
  return res;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(database.getCalendarEvent).mockResolvedValue(null as never);
  vi.mocked(database.getDealState).mockResolvedValue({ state: 'meeting_scheduled' } as never);
});

describe('buildMeetingSuggestions (šablony podle města)', () => {
  it('stejné město: 3 návrhy seřazené podle skóre, první kavárna', () => {
    const s = buildMeetingSuggestions('Praha 4', 'Praha');
    expect(s).toHaveLength(3);
    expect(s[0].place.name).toContain('Praha');
    expect(s[0].score).toBeGreaterThanOrEqual(s[1].score);
    expect(s[1].score).toBeGreaterThanOrEqual(s[2].score);
  });

  it('různá města mají nižší skóre než stejné město', () => {
    const same = buildMeetingSuggestions('Brno', 'Brno');
    const diff = buildMeetingSuggestions('Brno', 'Praha');
    expect(diff[0].score).toBeLessThan(same[0].score);
    expect(diff[0].place.name).toContain('Brno');
  });

  it('neznámá lokalita spadne na Prahu', () => {
    const s = buildMeetingSuggestions('', undefined);
    expect(s[0].place.name).toContain('Praha');
  });
});

describe('suggest', () => {
  it('poctivě označí šablonový zdroj a chybějící Google Places', async () => {
    const res = mockRes();
    await suggest({ body: { offerLocation: 'Ostrava', demandLocation: 'Ostrava' } } as never, res);
    expect(res.body.success).toBe(true);
    expect(res.body.source).toBe('template');
    expect(res.body.note).toMatch(/Google Places není připojené/);
    expect(res.body.suggestions).toHaveLength(3);
  });
});

describe('schedule', () => {
  it('bez matchKey/suggestion vrátí 400 a nic neuloží', async () => {
    const res = mockRes();
    await schedule({ body: {} } as never, res);
    expect(res.statusCode).toBe(400);
    expect(database.saveCalendarEvent).not.toHaveBeenCalled();
  });

  it('uloží událost s iCal a přepne obchod na meeting_scheduled', async () => {
    const res = mockRes();
    const suggestion = buildMeetingSuggestions('Praha', 'Praha')[0];
    await schedule({ body: { matchKey: 'a__b', suggestion } } as never, res);
    expect(res.body.success).toBe(true);
    expect(database.saveCalendarEvent).toHaveBeenCalledTimes(1);
    const event = vi.mocked(database.saveCalendarEvent).mock.calls[0][0] as any;
    expect(event.icalData).toContain('VCALENDAR');
    expect(event.status).toBe('confirmed');
    expect(database.updateDealState).toHaveBeenCalledWith(
      'a__b', 'meeting_scheduled', expect.objectContaining({ location: event.location }),
    );
  });
});

describe('sendReminder', () => {
  it('bez matchKey vrátí 400', async () => {
    const res = mockRes();
    await sendReminder({ body: {} } as never, res);
    expect(res.statusCode).toBe(400);
    expect(wsService.broadcast).not.toHaveBeenCalled();
  });

  it('existující schůzku potvrdí a pošle připomínku do GUI (WebSocket)', async () => {
    vi.mocked(database.getCalendarEvent).mockResolvedValue(
      { match_key: 'a__b', start_at: '2026-12-23T11:00:00.000Z' } as never,
    );
    const res = mockRes();
    await sendReminder({ body: { matchKey: 'a__b' } } as never, res);
    expect(database.updateCalendarEventStatus).toHaveBeenCalledWith('a__b', 'confirmed');
    expect(wsService.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'meeting_reminder' }),
    );
    expect(res.body.success).toBe(true);
  });
});

describe('cancel/complete', () => {
  it('cancel zruší událost i obchod', async () => {
    const res = mockRes();
    await cancelMeeting({ params: { matchKey: 'a__b' } } as never, res);
    expect(database.updateCalendarEventStatus).toHaveBeenCalledWith('a__b', 'cancelled');
    expect(database.updateDealState).toHaveBeenCalledWith('a__b', 'cancelled');
  });

  it('complete dokončí událost i obchod', async () => {
    const res = mockRes();
    await completeMeeting({ params: { matchKey: 'a__b' } } as never, res);
    expect(database.updateCalendarEventStatus).toHaveBeenCalledWith('a__b', 'completed');
    expect(database.updateDealState).toHaveBeenCalledWith('a__b', 'completed');
  });
});

describe('feedback', () => {
  it('bez match_key vrátí 400', async () => {
    const res = mockRes();
    await feedback({ body: { rating: 5 } } as never, res);
    expect(res.statusCode).toBe(400);
    expect(database.saveMeetingFeedback).not.toHaveBeenCalled();
  });

  it('kladné hodnocení uzavře obchod a naplánuje follow-up', async () => {
    const res = mockRes();
    await feedback({ body: { matchKey: 'a__b', rating: 5, feedbackText: 'ok' } } as never, res);
    expect(database.saveMeetingFeedback).toHaveBeenCalledTimes(1);
    expect(database.scheduleFollowup).toHaveBeenCalledTimes(1);
    expect(database.updateDealState).toHaveBeenCalledWith('a__b', 'completed');
    expect(res.body.success).toBe(true);
  });

  it('nízké hodnocení obchod pozastaví (stalled)', async () => {
    const res = mockRes();
    await feedback({ body: { matchKey: 'a__b', rating: 2, wouldMeetAgain: false } } as never, res);
    expect(database.scheduleFollowup).not.toHaveBeenCalled();
    expect(database.updateDealState).toHaveBeenCalledWith('a__b', 'stalled');
  });
});
