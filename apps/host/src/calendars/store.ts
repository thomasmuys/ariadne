import {
  addDays,
  LABEL_COLORS,
  MAX_CALENDARS,
  type Calendar,
  type CalendarEvent,
  type CalendarEventDetails,
  type LabelColor,
  type RpcParams,
} from '@ariadne/contracts';
import { and, asc, eq, gt, gte, isNull, lt, or, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
  calendarEventNotes,
  calendarEvents,
  calendars,
  NO_CALENDAR_LINK,
} from '../db/calendars-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';
import { searchEvents } from './search.ts';
import type { ParsedCalendar } from './ics.ts';

const EVENT_FIELDS = {
  id: calendarEvents.id,
  calendarId: calendarEvents.calendarId,
  title: calendarEvents.title,
  location: calendarEvents.location,
  attendees: calendarEvents.attendees,
  allDay: calendarEvents.allDay,
  start: calendarEvents.start,
  end: calendarEvents.end,
  callUrl: calendarEvents.callUrl,
};

type Row = typeof calendars.$inferSelect;

/** Rows per insert: SQLite takes at most 32,766 values in one statement. */
const INSERT_ROWS = 500;

/** Colours new calendars take in turn; gray is left for the user to pick. */
const NEW_COLORS = LABEL_COLORS.filter((color) => color !== 'gray');

function calendarOf(row: Row): Calendar {
  const hasLink = row.url !== NO_CALENDAR_LINK;
  const site = hasLink ? new URL(row.url).hostname : '';
  return {
    id: row.id,
    name: row.name ?? row.feedName ?? (site || 'Calendar'),
    site,
    hasLink,
    color: row.color,
    shown: row.shown,
    syncedAt: row.syncedAt,
    problem: row.problem,
  };
}

/**
 * The calendars the workspace subscribes to and the events of their last
 * fetch. Fetching is `CalendarSync`'s; this keeps what it got.
 */
export class CalendarStore {
  readonly #db: WorkspaceDb;
  readonly #now: () => Date;

  constructor(db: WorkspaceDb, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  list(): Calendar[] {
    return this.#rows().map(calendarOf);
  }

  get(id: string): Calendar {
    return calendarOf(this.#row(id));
  }

  /** The link of each calendar that has one, by id, for fetching. */
  links(): { id: string; url: string }[] {
    return this.#rows()
      .filter(({ url }) => url !== NO_CALENDAR_LINK)
      .map(({ id, url }) => ({ id, url }));
  }

  /** Adds a calendar with the next colour no other calendar has. */
  add(url: string): Calendar {
    const rows = this.#rows();
    if (rows.length >= MAX_CALENDARS) {
      throw new RpcError(
        'bad_request',
        `Ariadne shows at most ${MAX_CALENDARS} calendars. Remove one first.`,
      );
    }
    refuseTaken(rows, url);
    const taken = new Set(rows.map((row) => row.color));
    const color =
      NEW_COLORS.find((c) => !taken.has(c)) ??
      NEW_COLORS[rows.length % NEW_COLORS.length] ??
      'blue';
    const row: Row = {
      id: randomUUID(),
      url,
      name: null,
      feedName: null,
      color,
      shown: true,
      createdAt: this.#now().toISOString(),
      syncedAt: null,
      problem: null,
    };
    this.#db.insert(calendars).values(row).run();
    return calendarOf(row);
  }

  update(
    id: string,
    {
      url,
      name,
      color,
      shown,
    }: {
      url?: string | undefined;
      name?: string | undefined;
      color?: LabelColor | undefined;
      shown?: boolean | undefined;
    },
  ): Calendar {
    const row = this.#row(id);
    const newLink = url !== undefined && url !== row.url;
    if (newLink) {
      refuseTaken(
        this.#rows().filter((other) => other.id !== id),
        url,
      );
    }
    const change = {
      // A new link starts over: the old link's problem no longer applies.
      ...(newLink ? { url, problem: null } : {}),
      ...(name === undefined ? {} : { name }),
      ...(color === undefined ? {} : { color }),
      ...(shown === undefined ? {} : { shown }),
    };
    if (Object.keys(change).length > 0) {
      this.#db.update(calendars).set(change).where(eq(calendars.id, id)).run();
    }
    return this.get(id);
  }

  remove(id: string): void {
    this.#row(id);
    this.#db.delete(calendars).where(eq(calendars.id, id)).run();
  }

  /**
   * Replaces a calendar's events with those of a fetch. Does nothing when
   * the calendar was removed while the fetch ran.
   */
  saveFetch(id: string, fetched: ParsedCalendar): void {
    this.#db.transaction((tx) => {
      const found = tx
        .select({ id: calendars.id })
        .from(calendars)
        .where(eq(calendars.id, id))
        .all();
      if (found.length === 0) return;
      tx.delete(calendarEvents).where(eq(calendarEvents.calendarId, id)).run();
      const rows = fetched.events.map((event) => ({
        ...event,
        calendarId: id,
      }));
      for (let i = 0; i < rows.length; i += INSERT_ROWS) {
        tx.insert(calendarEvents)
          .values(rows.slice(i, i + INSERT_ROWS))
          .run();
      }
      tx.update(calendars)
        .set({
          feedName: fetched.name,
          syncedAt: this.#now().toISOString(),
          problem: null,
        })
        .where(eq(calendars.id, id))
        .run();
    });
  }

  /** Notes why a fetch failed; the events of the last good one stay. */
  saveProblem(id: string, problem: string): void {
    this.#db
      .update(calendars)
      .set({ problem })
      .where(eq(calendars.id, id))
      .run();
  }

  /**
   * Every calendar's events that start before `before` and end after
   * `after`. Days and instants both compare as text, so `after` and
   * `before` are days and the caller widens them for time zones.
   */
  events(after: string, before: string): CalendarEvent[] {
    return this.#events(
      and(lt(calendarEvents.start, before), gt(calendarEvents.end, after)),
    );
  }

  search(params: RpcParams<'calendars.search'>) {
    return searchEvents(this.#db, params, this.#now());
  }

  /**
   * A page of the agenda on shown calendars, including both local days.
   * All-day ends are exclusive dates. Timed ends are instants, except a
   * zero-length event right at midnight still belongs to its start day.
   * Limit in SQL before loading descriptions from potentially large feeds.
   */
  agenda(from: string, to: string, offset: number, limit: number) {
    const until = addDays(to, 1);
    const midnight = (day: string) => new Date(`${day}T00:00:00`).toISOString();
    const first = midnight(from);
    const { allDay, start, end, calendarId, id } = calendarEvents;
    return this.#db
      .select({
        ...EVENT_FIELDS,
        description: calendarEvents.description,
        organizer: calendarEvents.organizer,
        row: calendars,
      })
      .from(calendarEvents)
      .innerJoin(calendars, eq(calendars.id, calendarId))
      .where(
        and(
          eq(calendars.shown, true),
          or(
            and(eq(allDay, true), lt(start, until), gt(end, from)),
            and(
              eq(allDay, false),
              lt(start, midnight(until)),
              or(gt(end, first), gte(start, first)),
            ),
          ),
        ),
      )
      .orderBy(start, calendarId, id)
      .limit(limit)
      .offset(offset)
      .all()
      .map(({ row, ...event }) => ({
        ...event,
        calendar: calendarOf(row).name,
      }));
  }

  /** One event occurrence, or undefined once a fetch dropped it. */
  event(calendarId: string, id: string): CalendarEvent | undefined {
    return this.#events(
      and(eq(calendarEvents.calendarId, calendarId), eq(calendarEvents.id, id)),
    )[0];
  }

  /**
   * One event occurrence with its description and organiser, or undefined
   * once a fetch dropped it.
   */
  details(calendarId: string, id: string): CalendarEventDetails | undefined {
    const event = this.event(calendarId, id);
    if (!event) return undefined;
    const row = this.#db
      .select({
        description: calendarEvents.description,
        organizer: calendarEvents.organizer,
      })
      .from(calendarEvents)
      .where(
        and(
          eq(calendarEvents.calendarId, calendarId),
          eq(calendarEvents.id, id),
        ),
      )
      .all()[0];
    return { ...event, description: '', organizer: '', ...row };
  }

  /** Links the meeting note `pageId` to an event, replacing an older one. */
  linkNote(calendarId: string, eventId: string, pageId: string): void {
    this.#db
      .insert(calendarEventNotes)
      .values({ calendarId, eventId, pageId })
      .onConflictDoUpdate({
        target: [calendarEventNotes.calendarId, calendarEventNotes.eventId],
        set: { pageId },
      })
      .run();
  }

  /** Events with their meeting note, when it is not in the trash. */
  #events(where: SQL | undefined): CalendarEvent[] {
    return this.#db
      .select({
        ...EVENT_FIELDS,
        notePageId: pages.id,
      })
      .from(calendarEvents)
      .leftJoin(
        calendarEventNotes,
        and(
          eq(calendarEventNotes.calendarId, calendarEvents.calendarId),
          eq(calendarEventNotes.eventId, calendarEvents.id),
        ),
      )
      .leftJoin(
        pages,
        and(eq(pages.id, calendarEventNotes.pageId), isNull(pages.trashedAt)),
      )
      .where(where)
      .orderBy(asc(calendarEvents.start))
      .all();
  }

  #rows(): Row[] {
    return this.#db
      .select()
      .from(calendars)
      .orderBy(asc(calendars.createdAt), asc(calendars.id))
      .all();
  }

  #row(id: string): Row {
    const row = this.#db
      .select()
      .from(calendars)
      .where(eq(calendars.id, id))
      .all()[0];
    if (!row) throw new RpcError('bad_request', 'That calendar was removed.');
    return row;
  }
}

function refuseTaken(rows: Row[], url: string): void {
  if (rows.some((row) => row.url === url)) {
    throw new RpcError('bad_request', 'That calendar is already added.');
  }
}
