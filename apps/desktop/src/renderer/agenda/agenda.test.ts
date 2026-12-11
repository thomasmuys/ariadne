import type { Calendar, CalendarEvent } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Clock } from '../calendars/day-events.ts';
import { agendaRows } from './agenda.ts';

/** Brussels in winter: UTC+1. */
const brussels: Clock = {
  dayOf: (instant) =>
    new Date(Date.parse(instant) + 3_600_000).toISOString().slice(0, 10),
  timeOf: (instant) =>
    new Date(Date.parse(instant) + 3_600_000).toISOString().slice(11, 16),
};

const work: Calendar = {
  id: '00000000-0000-4000-b000-000000000001',
  name: 'Work',
  site: 'outlook.office365.com',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: '2026-12-10T08:00:00.000Z',
  problem: null,
};
const hidden: Calendar = {
  ...work,
  id: '00000000-0000-4000-b000-000000000002',
  shown: false,
};

const event = (
  title: string,
  start: string,
  end: string,
  calendar = work,
): CalendarEvent => ({
  id: title,
  calendarId: calendar.id,
  title,
  location: '',
  attendees: [],
  allDay: !start.includes('T'),
  start,
  end,
  callUrl: null,
  notePageId: null,
});

// Brussels times: 09:00–09:15 standup, 10:00–11:00 review, 14:00–15:00 call.
const DAY = [
  event('Call', '2026-12-10T13:00:00.000Z', '2026-12-10T14:00:00.000Z'),
  event('Standup', '2026-12-10T08:00:00.000Z', '2026-12-10T08:15:00.000Z'),
  event('Review', '2026-12-10T09:00:00.000Z', '2026-12-10T10:00:00.000Z'),
  event('Holiday', '2026-12-10', '2026-12-11'),
  event(
    'Private',
    '2026-12-10T09:00:00.000Z',
    '2026-12-10T10:00:00.000Z',
    hidden,
  ),
  event('Trip', '2026-12-09T16:00:00.000Z', '2026-12-10T07:30:00.000Z'),
];

const rows = (now: string, day = '2026-12-10') =>
  agendaRows(DAY, [work, hidden], {
    day,
    now: new Date(now),
    clock: brussels,
  }).map((row) => [row.event.title, row.when, row.mark ?? '', row.past]);

describe('agendaRows', () => {
  it('lists the day, events from before it and all-day ones first, and marks the event under way', () => {
    // 10:30 in Brussels.
    expect(rows('2026-12-10T09:30:00.000Z')).toEqual([
      ['Trip', 'Until 08:30', '', true],
      ['Holiday', 'All day', '', false],
      ['Standup', '09:00–09:15', '', true],
      ['Review', '10:00–11:00', 'now', false],
      ['Call', '14:00–15:00', '', false],
    ]);
  });

  it('marks the next event when none is under way', () => {
    // 12:00 in Brussels.
    expect(rows('2026-12-10T11:00:00.000Z').map((r) => r[2])).toEqual([
      '',
      '',
      '',
      '',
      'next',
    ]);
    // After the last one, nothing is next.
    expect(rows('2026-12-10T20:00:00.000Z').map((r) => r[2])).toEqual([
      '',
      '',
      '',
      '',
      '',
    ]);
  });

  it('marks nothing on another day than today', () => {
    expect(rows('2026-12-09T09:30:00.000Z')).toEqual([
      ['Trip', 'Until 08:30', '', false],
      ['Holiday', 'All day', '', false],
      ['Standup', '09:00–09:15', '', false],
      ['Review', '10:00–11:00', '', false],
      ['Call', '14:00–15:00', '', false],
    ]);
  });
});
