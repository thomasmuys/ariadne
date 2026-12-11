import type { Calendar, CalendarEvent } from '@ariadne/contracts';
import { localDay } from '../daily-note.ts';
import { addDays } from '../task-calendar.ts';

/** An event as one day of the calendar view shows it. */
export interface DayEvent {
  event: CalendarEvent;
  calendar: Calendar;
  /** Its start, "09:30", on the day it starts; null all day and after. */
  time: string | null;
}

/** Days and times in the window's own time zone; tests pass a fixed one. */
export interface Clock {
  /** The day an instant falls on, `YYYY-MM-DD`. */
  dayOf(instant: string): string;
  /** The time of day an instant shows, such as "09:30". */
  timeOf(instant: string): string;
}

/**
 * Made once: `toLocaleTimeString` builds a new formatter on every call,
 * which took most of the time a week of 1,000 events needs to draw.
 */
const shortTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

export const localClock: Clock = {
  dayOf: (instant) => localDay(new Date(instant)),
  timeOf: (instant) => shortTime.format(new Date(instant)),
};

/** The first and last day an event covers, in the clock's zone. */
export function daysCovered(
  event: CalendarEvent,
  clock: Clock,
): { first: string; last: string } {
  if (event.allDay) {
    const last = addDays(event.end, -1);
    return {
      first: event.start,
      last: last < event.start ? event.start : last,
    };
  }
  const first = clock.dayOf(event.start);
  // An event that ends at midnight does not reach into the next day.
  const end = Date.parse(event.end) - 1;
  const last =
    end > Date.parse(event.start)
      ? clock.dayOf(new Date(end).toISOString())
      : first;
  return { first, last };
}

/**
 * The events of shown calendars on each of `days`: all-day ones first,
 * then by start. An event over several days shows on each of them.
 */
export function eventsByDay(
  events: readonly CalendarEvent[],
  calendars: readonly Calendar[],
  days: readonly string[],
  clock: Clock = localClock,
): Map<string, DayEvent[]> {
  const shown = new Map(calendars.filter((c) => c.shown).map((c) => [c.id, c]));
  const byDay = new Map<string, DayEvent[]>();
  for (const event of events) {
    const calendar = shown.get(event.calendarId);
    if (!calendar) continue;
    const { first, last } = daysCovered(event, clock);
    for (const day of days) {
      if (day < first || day > last) continue;
      const time =
        event.allDay || day !== first ? null : clock.timeOf(event.start);
      const list = byDay.get(day);
      const item = { event, calendar, time };
      if (list) list.push(item);
      else byDay.set(day, [item]);
    }
  }
  for (const list of byDay.values()) list.sort(byStart);
  return byDay;
}

function byStart(a: DayEvent, b: DayEvent): number {
  if ((a.time === null) !== (b.time === null)) return a.time === null ? -1 : 1;
  return (
    a.event.start.localeCompare(b.event.start) ||
    a.event.title.localeCompare(b.event.title)
  );
}

/** What an event's tooltip and screen reader text say. */
export function describeEvent(
  { event, calendar, time }: DayEvent,
  clock: Clock = localClock,
): string {
  const when = event.allDay
    ? 'All day'
    : time === null
      ? `Until ${clock.timeOf(event.end)}`
      : `${time} to ${clock.timeOf(event.end)}`;
  const where = event.location ? `, ${event.location}` : '';
  return `${when}: ${event.title || 'Busy'}${where} (${calendar.name})`;
}
