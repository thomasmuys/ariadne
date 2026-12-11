import type { Calendar, CalendarEvent } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { DayEvent } from '../calendars/day-events.ts';
import {
  allDayBars,
  inAllDayRow,
  layoutDay,
  type GridClock,
} from './time-grid.ts';

/** Brussels in winter: UTC+1. */
const brussels: GridClock = {
  dayOf: (instant) =>
    new Date(Date.parse(instant) + 3_600_000).toISOString().slice(0, 10),
  timeOf: (instant) =>
    new Date(Date.parse(instant) + 3_600_000).toISOString().slice(11, 16),
  minutesOf: (instant) => {
    const local = new Date(Date.parse(instant) + 3_600_000);
    return local.getUTCHours() * 60 + local.getUTCMinutes();
  },
};

const work: Calendar = {
  id: '00000000-0000-4000-b000-000000000001',
  name: 'Work',
  site: 'outlook.office365.com',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: null,
  problem: null,
};

/** An event at Brussels times on 2026-12-10, such as `09:00` to `10:00`. */
function at(title: string, from: string, to: string): DayEvent {
  const instant = (time: string, day = '2026-12-10') =>
    new Date(Date.parse(`${day}T${time}:00+01:00`)).toISOString();
  const end = to === '24:00' ? instant('00:00', '2026-12-11') : instant(to);
  const event: CalendarEvent = {
    id: title,
    calendarId: work.id,
    title,
    location: '',
    attendees: [],
    callUrl: null,
    notePageId: null,
    allDay: false,
    start: instant(from),
    end,
  };
  return { event, calendar: work, time: from };
}

const place = (events: DayEvent[], day = '2026-12-10') =>
  layoutDay(events, day, brussels).map((block) => [
    block.shown.event.title,
    block.top,
    block.bottom,
    `${block.column}/${block.columns}`,
    block.span,
  ]);

describe('layoutDay', () => {
  it('places events by their local start and end', () => {
    expect(place([at('Standup', '09:00', '09:15')])).toEqual([
      ['Standup', 540, 555, '0/1', 1],
    ]);
  });

  it('puts overlapping events side by side and widens one with room', () => {
    expect(
      place([
        at('Review', '10:00', '12:00'),
        at('Call', '10:30', '11:00'),
        at('Lunch', '11:00', '11:30'),
        at('Focus', '14:00', '15:00'),
      ]),
    ).toEqual([
      ['Review', 600, 720, '0/2', 1],
      ['Call', 630, 660, '1/2', 1],
      // The call has ended: lunch takes its column.
      ['Lunch', 660, 690, '1/2', 1],
      // A new group, alone: the whole column.
      ['Focus', 840, 900, '0/1', 1],
    ]);
  });

  it('widens an event into a column its neighbours leave free', () => {
    expect(
      place([
        at('A', '09:00', '11:00'),
        at('B', '09:00', '10:00'),
        at('C', '09:30', '10:00'),
        at('D', '10:00', '11:00'),
      ]),
    ).toEqual([
      ['A', 540, 660, '0/3', 1],
      ['B', 540, 600, '1/3', 1],
      ['C', 570, 600, '2/3', 1],
      // B and C have ended: D takes both their columns.
      ['D', 600, 660, '1/3', 2],
    ]);
  });

  it('gives a short event room, so the next one sits beside it', () => {
    expect(
      place([at('Ping', '09:00', '09:05'), at('Sync', '09:10', '09:40')]),
    ).toEqual([
      ['Ping', 540, 545, '0/2', 1],
      ['Sync', 550, 580, '1/2', 1],
    ]);
  });

  it('cuts an event over midnight at the edge of each day', () => {
    const late = at('Deploy', '23:00', '23:00');
    late.event.end = new Date(
      Date.parse('2026-12-11T01:30:00+01:00'),
    ).toISOString();
    expect(place([late])).toEqual([['Deploy', 1380, 1440, '0/1', 1]]);
    expect(place([late], '2026-12-11')).toEqual([['Deploy', 0, 90, '0/1', 1]]);
  });

  it('ends an event that stops at midnight at the bottom of its day', () => {
    expect(place([at('Late shift', '22:00', '24:00')])).toEqual([
      ['Late shift', 1320, 1440, '0/1', 1],
    ]);
  });

  it('leaves all-day and day-long events to the all-day row', () => {
    const conference = at('Conference', '09:00', '09:00');
    conference.event.end = new Date(
      Date.parse('2026-12-12T09:00:00+01:00'),
    ).toISOString();
    const holiday: DayEvent = {
      event: {
        ...at('Holiday', '00:00', '00:00').event,
        allDay: true,
        start: '2026-12-10',
        end: '2026-12-11',
      },
      calendar: work,
      time: null,
    };
    expect(inAllDayRow(conference)).toBe(true);
    expect(inAllDayRow(holiday)).toBe(true);
    expect(inAllDayRow(at('Call', '09:00', '10:00'))).toBe(false);
    expect(place([conference, holiday])).toEqual([]);
  });
});

describe('allDayBars', () => {
  const WEEK = [
    '2026-12-07',
    '2026-12-08',
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
    '2026-12-13',
  ];
  const bars = (items: [string, string, string][]) =>
    allDayBars(
      items.map(([item, first, last]) => ({ item, first, last })),
      WEEK,
    ).map((bar) => [
      bar.item,
      bar.start,
      bar.end,
      bar.lane,
      bar.continuesBefore,
      bar.continuesAfter,
    ]);

  it('lays bars over their days, longest first, in the first free lane', () => {
    expect(
      bars([
        ['T-1', '2026-12-08', '2026-12-08'],
        ['Trip', '2026-12-08', '2026-12-10'],
        ['T-2', '2026-12-09', '2026-12-09'],
        ['T-3', '2026-12-11', '2026-12-11'],
      ]),
    ).toEqual([
      ['Trip', 1, 3, 0, false, false],
      ['T-1', 1, 1, 1, false, false],
      ['T-2', 2, 2, 1, false, false],
      // The trip has ended by Friday: back to the first lane.
      ['T-3', 4, 4, 0, false, false],
    ]);
  });

  it('cuts bars at the edges of the days shown and leaves out the rest', () => {
    expect(
      bars([
        ['Holiday', '2026-12-01', '2026-12-08'],
        ['Leave', '2026-12-12', '2026-12-20'],
        ['Last week', '2026-11-30', '2026-12-06'],
      ]),
    ).toEqual([
      ['Holiday', 0, 1, 0, true, false],
      ['Leave', 5, 6, 0, false, true],
    ]);
  });
});
