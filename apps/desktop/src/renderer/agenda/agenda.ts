import type { Calendar, CalendarEvent } from '@ariadne/contracts';
import {
  eventsByDay,
  localClock,
  type Clock,
  type DayEvent,
} from '../calendars/day-events.ts';

/** An event on the agenda: when it is, and where it stands against now. */
export interface AgendaRow extends DayEvent {
  /** `09:30–10:00`, `All day`, or `Until 11:00` after the first day. */
  when: string;
  /** The event under way now, or the next one when none is. */
  mark: 'now' | 'next' | undefined;
  /** It ended before now. */
  past: boolean;
}

/**
 * The events of shown calendars on `day`, all-day ones first, then by
 * start. On today, the events under way are marked `now`; when none is, the
 * next one to start is marked `next`.
 */
export function agendaRows(
  events: readonly CalendarEvent[],
  calendars: readonly Calendar[],
  { day, now, clock = localClock }: { day: string; now: Date; clock?: Clock },
): AgendaRow[] {
  const at = now.getTime();
  const isToday = clock.dayOf(now.toISOString()) === day;
  const rows = (
    eventsByDay(events, calendars, [day], clock).get(day) ?? []
  ).map((shown): AgendaRow => {
    const { event, time } = shown;
    const timed = !event.allDay;
    return {
      ...shown,
      when: !timed
        ? 'All day'
        : time === null
          ? `Until ${clock.timeOf(event.end)}`
          : `${time}–${clock.timeOf(event.end)}`,
      mark:
        isToday &&
        timed &&
        Date.parse(event.start) <= at &&
        at < Date.parse(event.end)
          ? 'now'
          : undefined,
      past: isToday && timed && Date.parse(event.end) <= at,
    };
  });
  if (isToday && !rows.some((row) => row.mark === 'now')) {
    const next = rows.find(
      (row) => !row.event.allDay && Date.parse(row.event.start) > at,
    );
    if (next) next.mark = 'next';
  }
  return rows;
}
