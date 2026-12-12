import { z } from 'zod';
import { MAX_NARROWED_HITS, SearchSpan } from './search-scope.ts';
import { NoParams } from './no-params.ts';
import { LabelColor } from './colors.ts';
import { Page, PageId } from './pages.ts';
import { addDays } from './task-repeat.ts';
import { MAX_CALL_URL } from './calendar-calls.ts';

export const CalendarId = z.uuid();
export type CalendarId = z.infer<typeof CalendarId>;

/** The most calendars the workspace subscribes to. */
export const MAX_CALENDARS = 20;

/** The most days one `calendars.events` call covers: a month view and more. */
export const MAX_EVENT_DAYS = 100;

/**
 * A calendar's subscription link (its ICS address). Google, Outlook and
 * iCloud hand out `webcal://` links too; those are fetched over https.
 */
export const CalendarUrl = z
  .string()
  .trim()
  .max(4000)
  .transform((text) => text.replace(/^webcals?:\/\//i, 'https://'))
  .pipe(
    z.url({
      protocol: /^https?$/,
      error: 'Paste a calendar link that starts with https:// or webcal://.',
    }),
  );

/** A calendar's name: one line, no surrounding spaces. */
export const CalendarName = z
  .string()
  .max(400)
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'Give the calendar a name.').max(80));

/** A calendar the workspace subscribes to, as the calendar view lists it. */
export const Calendar = z.object({
  id: CalendarId,
  name: z.string(),
  /**
   * The site the link points at, such as `outlook.office365.com`; empty
   * without a link.
   */
  site: z.string(),
  /**
   * False when the calendar has no link: backups leave links out, so a
   * calendar restored on another computer waits for the user to paste it.
   */
  hasLink: z.boolean(),
  color: LabelColor,
  /** False when the user hid its events in the calendar view. */
  shown: z.boolean(),
  /** When its events were last fetched; null before the first time. */
  syncedAt: z.iso.datetime().nullable(),
  /** Why the last fetch failed, in words for the user; null when it worked. */
  problem: z.string().nullable(),
});
export type Calendar = z.infer<typeof Calendar>;

/**
 * One occurrence of an event from a calendar. An all-day event has days
 * (`2026-12-24`, its end the day after the last); any other has instants.
 */
export const CalendarEvent = z.object({
  /** Unique within its calendar, also for each occurrence of a series. */
  id: z.string(),
  calendarId: CalendarId,
  title: z.string(),
  location: z.string(),
  /** Who is invited, by name or address, as the feed lists them. */
  attendees: z.array(z.string()),
  allDay: z.boolean(),
  start: z.union([z.iso.date(), z.iso.datetime()]),
  end: z.union([z.iso.date(), z.iso.datetime()]),
  /**
   * Its Teams, Meet, Zoom or Webex link (`findCallLink`), which Join opens;
   * null when it has none.
   */
  callUrl: z.string().max(MAX_CALL_URL).nullable(),
  /** The meeting note made for it, while that page is not in the trash. */
  notePageId: PageId.nullable(),
});
export type CalendarEvent = z.infer<typeof CalendarEvent>;

/** The most characters of an event's description that are kept. */
export const MAX_EVENT_DESCRIPTION = 8000;

/**
 * An event with what only its details show: the description as plain text
 * (HTML from the feed turned into text, links kept as addresses) and who
 * organises it.
 */
export const CalendarEventDetails = CalendarEvent.extend({
  description: z.string().max(MAX_EVENT_DESCRIPTION),
  /** The organiser's name, or else address; empty when the feed has none. */
  organizer: z.string().max(200),
});
export type CalendarEventDetails = z.infer<typeof CalendarEventDetails>;

// The palette needs neither attendees nor the full invitation.
const EventSearchHit = CalendarEvent.pick({
  calendarId: true,
  id: true,
  title: true,
  location: true,
  start: true,
  end: true,
  allDay: true,
  callUrl: true,
});
export type EventSearchHit = z.infer<typeof EventSearchHit>;

export const CalendarMethods = {
  /** One matching occurrence per series, upcoming first, by start time. */
  'calendars.search': {
    params: SearchSpan.extend({
      query: z.string().max(500),
      limit: z.number().int().min(1).max(MAX_NARROWED_HITS).default(5),
    }),
    result: z.array(EventSearchHit),
  },
  /** Every calendar, in the order they were added. */
  'calendars.list': { params: NoParams, result: z.array(Calendar) },
  /**
   * Subscribes to a calendar by its link and fetches its events. Resolves
   * once the first fetch is done; `problem` says when it failed.
   */
  'calendars.add': {
    params: z.object({ url: CalendarUrl }),
    result: Calendar,
  },
  /**
   * Renames a calendar, changes its colour, shows or hides its events, or
   * gives it a new link. Resolves after a new link's first fetch.
   */
  'calendars.update': {
    params: z.object({
      id: CalendarId,
      url: CalendarUrl.optional(),
      name: CalendarName.optional(),
      color: LabelColor.optional(),
      shown: z.boolean().optional(),
    }),
    result: Calendar,
  },
  /** Unsubscribes from a calendar and forgets its events. */
  'calendars.remove': {
    params: z.object({ id: CalendarId }),
    result: z.null(),
  },
  /** Fetches every calendar's events now. Resolves once all are done. */
  'calendars.refresh': { params: NoParams, result: z.array(Calendar) },
  /**
   * The events of every calendar, shown or not, that may fall on the days
   * `from` to `to` in the client's time zone: a day more on each side, so
   * the client places them by its own clock.
   */
  'calendars.events': {
    params: z
      .object({ from: z.iso.date(), to: z.iso.date() })
      .refine(
        ({ from, to }) =>
          from <= to &&
          Date.parse(to) - Date.parse(from) <= MAX_EVENT_DAYS * 86_400_000,
        `Ask for at most ${MAX_EVENT_DAYS} days, from before to.`,
      ),
    result: z.array(CalendarEvent),
  },
  /**
   * One event occurrence with its description and organiser, or null once a
   * fetch dropped it.
   */
  'calendars.event': {
    params: z.object({
      calendarId: CalendarId,
      eventId: z.string().max(2000),
    }),
    result: CalendarEventDetails.nullable(),
  },
  /**
   * The event's meeting note: the page made for it before, or a new one
   * from the meeting template with the event's title, time and attendees.
   * `timeZone` is the client's, for the time the page shows.
   */
  'calendars.meetingNote': {
    params: z.object({
      calendarId: CalendarId,
      eventId: z.string().max(2000),
      timeZone: z.string().max(100),
    }),
    result: z.object({ page: Page, created: z.boolean() }),
  },
} as const;

/** Events the host pushes about calendars. */
export const CalendarEvents = [
  /** Calendars were added, changed or removed, or their events fetched. */
  z.object({
    type: z.literal('event'),
    event: z.literal('calendars.changed'),
    data: z.object({}),
  }),
] as const;

/**
 * The first and last day `event` covers, `YYYY-MM-DD`, with `dayOf` giving
 * the day an instant falls on in the zone shown. An all-day event's end is
 * the day after its last; a timed one ending at midnight stays off the next
 * day.
 */
export function eventDays(
  event: Pick<CalendarEvent, 'allDay' | 'start' | 'end'>,
  dayOf: (instant: string) => string,
): { first: string; last: string } {
  if (event.allDay) {
    const last = addDays(event.end, -1);
    return {
      first: event.start,
      last: last < event.start ? event.start : last,
    };
  }
  const first = dayOf(event.start);
  const end = Date.parse(event.end) - 1;
  const last =
    end > Date.parse(event.start) ? dayOf(new Date(end).toISOString()) : first;
  return { first, last };
}
