import {
  DEFAULT_MEETING_ALERT,
  MeetingAlertSetting,
  type CalendarEvent,
} from '@ariadne/contracts';
import { and, eq, gt, lt, lte, sql } from 'drizzle-orm';
import {
  calendarAlerts,
  calendarEvents,
  calendars,
} from '../db/calendars-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { mailAccounts } from '../db/mail-schema.ts';
import { workspaceMeta } from '../db/schema.ts';
import type { CalendarStore } from './store.ts';

/** Where the lead time is kept: minutes, or `off`. */
const SETTING_KEY = 'calendars.alertMinutes';

/**
 * How long after a meeting began its notification still comes, for an app
 * that was closed or asleep at the time: late, it still offers Join.
 */
const LATE_ALERT_MS = 10 * 60_000;

/** How long handed-out notifications are remembered after their start. */
const KEEP_MS = 2 * 86_400_000;

/** A plain email address, as feeds name a calendar after its owner. */
const ADDRESS = /^[^\s@]+@[^\s@]+$/;

/**
 * `name` as an address, lower case, or undefined when it is none. Google
 * names a person's own calendar after its owner, so a decline by that
 * address on that calendar is the owner's; a colleague's calendar names
 * the colleague, whose declines say nothing about the user's meetings.
 */
function addressOf(name: string | null): string | undefined {
  const text = (name ?? '').trim().toLowerCase();
  return ADDRESS.test(text) ? text : undefined;
}

/**
 * Meeting notifications: the lead time the user picked, and which timed
 * meetings are due a notification now. Each event occurrence is handed out
 * once per start (`calendar_alerts`), so a restart never repeats one and a
 * moved meeting notifies again.
 */
export class MeetingAlerts {
  readonly #db: WorkspaceDb;
  readonly #store: Pick<CalendarStore, 'event'>;

  constructor(db: WorkspaceDb, store: Pick<CalendarStore, 'event'>) {
    this.#db = db;
    this.#store = store;
  }

  /** Minutes before each meeting, or null when notifications are off. */
  minutes(): MeetingAlertSetting {
    const value = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, SETTING_KEY))
      .all()[0]?.value;
    if (value === undefined) return DEFAULT_MEETING_ALERT;
    if (value === 'off') return null;
    const parsed = MeetingAlertSetting.safeParse(Number(value));
    return parsed.success ? parsed.data : DEFAULT_MEETING_ALERT;
  }

  setMinutes(minutes: MeetingAlertSetting): MeetingAlertSetting {
    const value = minutes === null ? 'off' : String(minutes);
    this.#db
      .insert(workspaceMeta)
      .values({ key: SETTING_KEY, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
    return minutes;
  }

  /** Whether a meeting's notification is due and not yet handed out. */
  hasDue(now: Date): boolean {
    return this.#due(now, 1).length > 0;
  }

  /**
   * Hands out the meetings due a notification now, marking each as done,
   * declined ones too (they are left out of the answer). Forgets those
   * handed out long ago.
   */
  take(now: Date): CalendarEvent[] {
    return this.#db.transaction(() => {
      const due = this.#due(now);
      if (due.length > 0)
        this.#db
          .insert(calendarAlerts)
          .values(
            due.map(({ calendarId, id, start }) => ({
              calendarId,
              eventId: id,
              start,
            })),
          )
          .onConflictDoNothing()
          .run();
      this.#db
        .delete(calendarAlerts)
        .where(
          lt(
            calendarAlerts.start,
            new Date(now.getTime() - KEEP_MS).toISOString(),
          ),
        )
        .run();
      const own = this.#mailAddresses();
      const declined = ({ declinedBy, feedName }: (typeof due)[number]) =>
        declinedBy.some(
          (address) => own.has(address) || address === addressOf(feedName),
        );
      return due
        .filter((event) => !declined(event))
        .flatMap(
          ({ calendarId, id }) => this.#store.event(calendarId, id) ?? [],
        );
    });
  }

  /**
   * Timed events on shown calendars starting within the lead time, or
   * begun less than `LATE_ALERT_MS` ago and not over, that no notification
   * was handed out for at this start.
   */
  #due(now: Date, limit = 100) {
    const minutes = this.minutes();
    if (minutes === null) return [];
    const at = now.getTime();
    const iso = (ms: number) => new Date(ms).toISOString();
    return this.#db
      .select({
        calendarId: calendarEvents.calendarId,
        id: calendarEvents.id,
        start: calendarEvents.start,
        declinedBy: calendarEvents.declinedBy,
        feedName: calendars.feedName,
      })
      .from(calendarEvents)
      .innerJoin(calendars, eq(calendars.id, calendarEvents.calendarId))
      .where(
        and(
          eq(calendars.shown, true),
          eq(calendarEvents.allDay, false),
          lte(calendarEvents.start, iso(at + minutes * 60_000)),
          gt(calendarEvents.start, iso(at - LATE_ALERT_MS)),
          gt(calendarEvents.end, iso(at)),
          sql`NOT EXISTS (SELECT 1 FROM ${calendarAlerts} WHERE ${calendarAlerts.calendarId} = ${calendarEvents.calendarId} AND ${calendarAlerts.eventId} = ${calendarEvents.id} AND ${calendarAlerts.start} = ${calendarEvents.start})`,
        ),
      )
      .orderBy(calendarEvents.start)
      .limit(limit)
      .all();
  }

  /** The mail account's address, the user's own on every calendar. */
  #mailAddresses(): Set<string> {
    return new Set(
      this.#db
        .select({ user: mailAccounts.user })
        .from(mailAccounts)
        .all()
        .map(({ user }) => addressOf(user))
        .filter((address) => address !== undefined),
    );
  }
}
