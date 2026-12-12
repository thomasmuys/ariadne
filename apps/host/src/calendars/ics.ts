import { findCallLink, MAX_CALL_URL } from '@ariadne/contracts';
import ICAL from 'ical.js';
import { descriptionText } from './event-text.ts';

/** An event occurrence as the store keeps it (see `CalendarEvent`). */
interface ParsedEvent {
  id: string;
  seriesId?: string;
  title: string;
  location: string;
  /** Who is invited, by name or else address; at most `MAX_ATTENDEES`. */
  attendees: string[];
  allDay: boolean;
  start: string;
  end: string;
  /** Plain text, links as addresses (`descriptionText`). */
  description: string;
  /** Who organises it, by name or else address; empty when not said. */
  organizer: string;
  /** Its Teams, Meet, Zoom or Webex link, or null. */
  callUrl: string | null;
  /** The addresses of attendees who declined, lower case. */
  declinedBy: string[];
}

export interface ParsedCalendar {
  /** The name the feed gives itself, if any. */
  name: string | null;
  events: ParsedEvent[];
}

/** The stretch of time whose occurrences are kept. */
export interface Span {
  from: Date;
  to: Date;
}

/** The most occurrences one calendar keeps; the earliest win. */
export const MAX_EVENTS = 20_000;
/**
 * The most steps through repeat rules for one feed. A rule like "every
 * second since 1990" must not hold the host, whatever the feed says.
 */
const MAX_STEPS = 1_000_000;
/** The most steps for one series, so one long rule can't starve the rest. */
const MAX_SERIES_STEPS = 100_000;
/** Steps between breaks, so a long feed never holds the host for long. */
const STEPS_PER_TURN = 2_000;
/** How far before the span an occurrence is looked at, for its length. */
const LOOK_BACK_MS = 31 * 86_400_000;
const MAX_TITLE = 500;
const MAX_LOCATION = 300;
/** The most attendees kept for one event; the feed may list a whole company. */
export const MAX_ATTENDEES = 50;
const MAX_ATTENDEE = 120;

/** The feed is not a calendar, or is too broken to read. */
export class NotACalendar extends Error {}

/**
 * Reads an iCalendar feed into the occurrences of its events that overlap
 * `span`: repeating events are expanded, with their moved and cancelled
 * occurrences. Times named by a zone the feed doesn't define are read in
 * that zone when the system knows it, and in the host's own zone otherwise.
 */
export async function parseCalendar(
  text: string,
  span: Span,
): Promise<ParsedCalendar> {
  let root: ICAL.Component;
  try {
    const parsed = ICAL.parse(text) as unknown[];
    // Several calendars in one file: the first one.
    const first = Array.isArray(parsed[0]) ? parsed[0] : parsed;
    root = new ICAL.Component(first);
  } catch {
    throw new NotACalendar('The link did not return a calendar.');
  }
  if (root.name !== 'vcalendar') {
    throw new NotACalendar('The link did not return a calendar.');
  }
  const name = textOf(root.getFirstPropertyValue('x-wr-calname'), 200);
  const expander = new Expander(span);
  for (const series of seriesOf(root)) await expander.add(series);
  return { name: name || null, events: expander.events };
}

/** One event and the occurrences of it the feed moved or changed. */
interface Series {
  main: ICAL.Event;
  changes: ICAL.Event[];
}

/** The events by UID, each with its changed occurrences. */
function seriesOf(root: ICAL.Component): Series[] {
  const byUid = new Map<string, Series>();
  const orphans: Series[] = [];
  const changes: ICAL.Event[] = [];
  for (const component of root.getAllSubcomponents('vevent')) {
    // Without `exceptions`, ical.js ties every moved occurrence in the feed
    // to this event, whatever its UID, and scans the feed for each event.
    const event = new ICAL.Event(component, { exceptions: [] });
    if (event.isRecurrenceException()) changes.push(event);
    else if (!byUid.has(event.uid))
      byUid.set(event.uid, { main: event, changes: [] });
    // A second event with the same UID and no RECURRENCE-ID breaks the
    // standard; keep it as an event of its own.
    else orphans.push({ main: event, changes: [] });
  }
  for (const change of changes) {
    const series = byUid.get(change.uid);
    if (series) series.changes.push(change);
    else orphans.push({ main: change, changes: [] });
  }
  return [...byUid.values(), ...orphans];
}

/** Turns series into occurrences within a span, within the step budget. */
class Expander {
  readonly events: ParsedEvent[] = [];
  readonly #span: Span;
  /** How many events took each id, so a repeated one gets `#2`, `#3`. */
  readonly #taken = new Map<string, number>();
  readonly #used = new Set<string>();
  #steps = 0;

  constructor(span: Span) {
    this.#span = span;
  }

  async add({ main, changes }: Series): Promise<void> {
    if (this.events.length >= MAX_EVENTS || this.#steps >= MAX_STEPS) return;
    await this.#step();
    if (!main.isRecurring()) {
      if (!cancelled(main.component)) {
        this.#keep(main.uid || 'event', main, {
          start: main.startDate,
          end: main.endDate,
        });
      }
      return;
    }
    for (const change of changes) main.relateException(change);
    const kept = await this.#expand(main, changes);
    this.#keepMovedIn(main, changes, kept);
  }

  /** Walks a series' rule through the span. Returns the occurrences seen. */
  async #expand(main: ICAL.Event, changes: ICAL.Event[]): Promise<Set<string>> {
    const to = ICAL.Time.fromJSDate(this.#span.to, true);
    const early = ICAL.Time.fromJSDate(
      new Date(this.#span.from.getTime() - LOOK_BACK_MS),
      true,
    );
    const moved = new Set(changes.map((c) => c.recurrenceId.toString()));
    const iterator = main.iterator();
    const kept = new Set<string>();
    for (
      let steps = 0;
      steps < MAX_SERIES_STEPS &&
      this.#steps < MAX_STEPS &&
      this.events.length < MAX_EVENTS;
      steps++
    ) {
      // Typed as always a time, but undefined once the rule runs out.
      const next = iterator.next() as ICAL.Time | undefined;
      if (!next) break;
      await this.#step();
      if (next.compare(to) > 0) break;
      // Far before the span: skip the costly details unless it was moved.
      if (next.compare(early) < 0 && !moved.has(next.toString())) continue;
      const details = occurrenceOf(main, next);
      kept.add(details.recurrenceId.toString());
      if (cancelled(details.item.component)) continue;
      this.#keep(
        `${main.uid}/${details.recurrenceId.toString()}`,
        details.item,
        {
          start: details.startDate,
          end: details.endDate,
        },
        main.uid,
      );
    }
    return kept;
  }

  /**
   * Keeps occurrences moved into the span from a time after it, which the
   * rule stopped before reaching.
   */
  #keepMovedIn(
    main: ICAL.Event,
    changes: ICAL.Event[],
    kept: Set<string>,
  ): void {
    const to = ICAL.Time.fromJSDate(this.#span.to, true);
    for (const change of changes) {
      const was = change.recurrenceId.toString();
      if (kept.has(was) || cancelled(change.component)) continue;
      if (change.recurrenceId.compare(to) <= 0) continue;
      this.#keep(
        `${main.uid}/${was}`,
        change,
        {
          start: change.startDate,
          end: change.endDate,
        },
        main.uid,
      );
    }
  }

  /** Counts a step, and lets the host do other work now and then. */
  async #step(): Promise<void> {
    this.#steps += 1;
    if (this.#steps % STEPS_PER_TURN === 0) await nextTurn();
  }

  /** Keeps an occurrence when it overlaps the span. */
  #keep(
    id: string,
    item: ICAL.Event,
    times: { start: ICAL.Time; end: ICAL.Time },
    seriesId?: string,
  ): void {
    const allDay = times.start.isDate;
    const zone = tzidOf(item.component, 'dtstart');
    const start = isoOf(times.start, zone);
    let end = isoOf(times.end, tzidOf(item.component, 'dtend') ?? zone);
    // An all-day event lasts at least its day, any other at least an instant.
    if (end < start || (allDay && end === start)) end = nextDay(start, allDay);
    const { from, to } = this.#span;
    const spanFrom = allDay ? dayOf(from, -1) : from.toISOString();
    const spanTo = allDay ? dayOf(to, 1) : to.toISOString();
    if (start >= spanTo || end <= spanFrom) return;
    this.events.push({
      id: this.#unique(id),
      ...(seriesId ? { seriesId } : {}),
      title: textOf(item.summary, MAX_TITLE),
      location: textOf(item.location, MAX_LOCATION),
      attendees: attendeesOf(item.component),
      declinedBy: declinedBy(item.component),
      allDay,
      start,
      end,
      ...detailsOf(item.component),
    });
  }

  /**
   * `id`, or `id#2`, `id#3` for later events that share it. The count goes
   * on from the last one taken, so many copies of one UID stay cheap.
   */
  #unique(id: string): string {
    let n = this.#taken.get(id) ?? 0;
    let unique: string;
    do {
      n += 1;
      unique = n === 1 ? id : `${id}#${n}`;
    } while (this.#used.has(unique));
    this.#taken.set(id, n);
    this.#used.add(unique);
    return unique;
  }
}

/** One occurrence of a repeating event (ical.js's `occurrenceDetails`). */
interface Occurrence {
  recurrenceId: ICAL.Time;
  item: ICAL.Event;
  startDate: ICAL.Time;
  endDate: ICAL.Time;
}

/**
 * The details of an occurrence, named here: ical.js declares their type
 * through an import path that ESLint's type checker can't follow.
 */
const occurrenceOf = (event: ICAL.Event, time: ICAL.Time): Occurrence =>
  event.getOccurrenceDetails(time);

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

const cancelled = (component: ICAL.Component) =>
  String(component.getFirstPropertyValue('status') ?? '').toUpperCase() ===
  'CANCELLED';

/** One line of text, trimmed and capped. */
function textOf(value: unknown, max: number): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, max)
    : '';
}

/** Each attendee's address without `mailto:`, lower case. */
function addressOf(attendee: ICAL.Property): string {
  return textOf(attendee.getFirstValue(), MAX_ATTENDEE)
    .replace(/^mailto:/i, '')
    .toLowerCase();
}

/** The addresses of the attendees who declined (`PARTSTAT=DECLINED`). */
function declinedBy(component: ICAL.Component): string[] {
  const declined = new Set<string>();
  for (const attendee of component.getAllProperties('attendee')) {
    if (declined.size >= MAX_ATTENDEES) break;
    const status = attendee.getParameter('partstat');
    if (typeof status !== 'string' || status.toUpperCase() !== 'DECLINED')
      continue;
    const address = addressOf(attendee);
    if (address) declined.add(address);
  }
  return [...declined];
}

/**
 * Who an event invites: each attendee's name (`CN`), or else the address
 * without `mailto:`, once each, in the feed's order.
 */
function attendeesOf(component: ICAL.Component): string[] {
  const names = new Set<string>();
  for (const attendee of component.getAllProperties('attendee')) {
    if (names.size >= MAX_ATTENDEES) break;
    const address = textOf(attendee.getFirstValue(), MAX_ATTENDEE).replace(
      /^mailto:/i,
      '',
    );
    const name = textOf(attendee.getParameter('cn'), MAX_ATTENDEE) || address;
    if (name) names.add(name);
  }
  return [...names];
}

/** A property's raw text, or empty when it has none. */
function rawOf(component: ICAL.Component, name: string): string {
  const value = component.getFirstPropertyValue(name);
  return typeof value === 'string' ? value : '';
}

/** Where the feed puts a meeting's call link of its own, first wins. */
const CALL_FIELDS = [
  'x-google-conference',
  'x-microsoft-skypeteamsmeetingurl',
  'x-microsoft-onlinemeetingexternallink',
  'location',
  'url',
];

/**
 * What an event's details show beyond its title and time: its description
 * (the HTML copy when the plain one is empty), organiser and call link.
 */
function detailsOf(
  component: ICAL.Component,
): Pick<ParsedEvent, 'description' | 'organizer' | 'callUrl'> {
  const plain = rawOf(component, 'description');
  const html = rawOf(component, 'x-alt-desc');
  const organizer = component.getFirstProperty('organizer');
  const address = textOf(organizer?.getFirstValue(), MAX_ATTENDEE).replace(
    /^mailto:/i,
    '',
  );
  const callUrl = findCallLink([
    ...CALL_FIELDS.map((name) => rawOf(component, name)),
    plain,
    html,
  ]);
  return {
    description: descriptionText(plain, html),
    organizer: textOf(organizer?.getParameter('cn'), MAX_ATTENDEE) || address,
    callUrl: callUrl && callUrl.length <= MAX_CALL_URL ? callUrl : null,
  };
}

/** `date` moved by `days`, as a day in UTC. */
function dayOf(date: Date, days: number): string {
  return new Date(date.getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** A day (`2026-12-10`) moved by `days`. */
export function shiftDay(day: string, days: number): string {
  return dayOf(new Date(`${day}T12:00:00Z`), days);
}

/** The day after `start` for an all-day event; `start` itself otherwise. */
function nextDay(start: string, allDay: boolean): string {
  return allDay ? shiftDay(start, 1) : start;
}

/** The zone a time property names with `TZID`, if any. */
function tzidOf(component: ICAL.Component, name: string): string | undefined {
  const zone = component.getFirstProperty(name)?.getParameter('tzid');
  return typeof zone === 'string' ? zone : undefined;
}

/**
 * A day for an all-day time, a UTC instant for any other. `named` is the
 * zone its property names, which ical.js leaves floating when the feed
 * doesn't define it.
 */
function isoOf(time: ICAL.Time, named: string | undefined): string {
  if (time.isDate) return time.toString().slice(0, 10);
  if (time.zone.tzid === 'floating' && named) {
    const instant = inZone(time, named);
    if (instant) return instant.toISOString();
  }
  return time.toJSDate().toISOString();
}

/**
 * The instant a wall-clock time has in an IANA zone the feed names but does
 * not define (Google and Apple often leave the definition out), or undefined
 * when the system doesn't know the zone.
 */
function inZone(time: ICAL.Time, zone: string): Date | undefined {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  } catch {
    return undefined;
  }
  const wall = Date.UTC(
    time.year,
    time.month - 1,
    time.day,
    time.hour,
    time.minute,
    time.second,
  );
  // The zone's offset at a guess, then again at the corrected instant, so a
  // time just after a daylight saving change lands right.
  let instant = wall - offsetAt(format, wall);
  instant = wall - offsetAt(format, instant);
  return new Date(instant);
}

/** How far ahead of UTC the zone's clock is at `instant`, in ms. */
function offsetAt(format: Intl.DateTimeFormat, instant: number): number {
  const parts = Object.fromEntries(
    format.formatToParts(new Date(instant)).map((p) => [p.type, p.value]),
  );
  const shown = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return shown - Math.floor(instant / 1000) * 1000;
}
