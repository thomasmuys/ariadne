import type { Calendar, CalendarEvent } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { describeEvent, eventsByDay, type Clock } from './day-events.ts';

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
const home: Calendar = {
  ...work,
  id: '00000000-0000-4000-b000-000000000002',
  name: 'Home',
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
  callUrl: null,
  notePageId: null,
  allDay: !start.includes('T'),
  start,
  end,
});

const WEEK = [
  '2026-12-07',
  '2026-12-08',
  '2026-12-09',
  '2026-12-10',
  '2026-12-11',
  '2026-12-12',
  '2026-12-13',
];

const titles = (byDay: ReturnType<typeof eventsByDay>, day: string) =>
  (byDay.get(day) ?? []).map((e) => [e.event.title, e.time]);

describe('eventsByDay', () => {
  it("places this week's meetings on their local days, all-day ones first", () => {
    const byDay = eventsByDay(
      [
        event(
          'Standup',
          '2026-12-10T08:30:00.000Z',
          '2026-12-10T08:45:00.000Z',
        ),
        // 23:30 UTC on the 9th is 00:30 on the 10th in Brussels.
        event(
          'Late call',
          '2026-12-09T23:30:00.000Z',
          '2026-12-10T00:00:00.000Z',
        ),
        event('Trip', '2026-12-09', '2026-12-12'),
        event(
          'Dentist',
          '2026-12-10T10:00:00.000Z',
          '2026-12-10T11:00:00.000Z',
          home,
        ),
      ],
      [work, home],
      WEEK,
      brussels,
    );
    expect(titles(byDay, '2026-12-09')).toEqual([['Trip', null]]);
    expect(titles(byDay, '2026-12-10')).toEqual([
      ['Trip', null],
      ['Late call', '00:30'],
      ['Standup', '09:30'],
    ]);
    expect(titles(byDay, '2026-12-11')).toEqual([['Trip', null]]);
    expect(byDay.has('2026-12-12')).toBe(false);
  });

  it('shows a meeting past midnight on both days, but not one ending at midnight', () => {
    const byDay = eventsByDay(
      [
        // 22:00 to 02:00 in Brussels.
        event(
          'Release',
          '2026-12-07T21:00:00.000Z',
          '2026-12-08T01:00:00.000Z',
        ),
        // 22:00 to midnight.
        event('Party', '2026-12-08T21:00:00.000Z', '2026-12-08T23:00:00.000Z'),
      ],
      [work],
      WEEK,
      brussels,
    );
    expect(titles(byDay, '2026-12-07')).toEqual([['Release', '22:00']]);
    expect(titles(byDay, '2026-12-08')).toEqual([
      ['Release', null],
      ['Party', '22:00'],
    ]);
    expect(byDay.has('2026-12-09')).toBe(false);
  });

  it('describes an event with its time, place and calendar', () => {
    const [shown] = eventsByDay(
      [
        {
          ...event(
            'Review',
            '2026-12-10T13:00:00.000Z',
            '2026-12-10T14:00:00.000Z',
          ),
          location: 'Room 4',
        },
      ],
      [work],
      WEEK,
      brussels,
    ).get('2026-12-10')!;
    expect(describeEvent(shown!, brussels)).toBe(
      '14:00 to 15:00: Review, Room 4 (Work)',
    );
  });
});
