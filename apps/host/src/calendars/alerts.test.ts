import {
  RpcMethods,
  type HostEvent,
  type RpcInput,
  type RpcParams,
  type RpcResult,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { calendarAlerts } from '../db/calendars-schema.ts';
import { mailAccounts } from '../db/mail-schema.ts';
import { openWorkspace } from '../workspace.ts';
import { parseCalendar } from './ics.ts';
import { calendarFeature } from './rpc.ts';

type Method =
  | 'calendars.alertSetting'
  | 'calendars.setAlertSetting'
  | 'calendars.takeAlerts'
  | 'calendars.update';

let database: OpenedDatabase;
let feature: ReturnType<typeof calendarFeature>;
let heard: HostEvent[];
/** The clock alerts read: Friday 11 December 2026, 13:50 UTC. */
let clock: Date;

function start(): void {
  feature = calendarFeature(
    {
      db: database.db,
      workspace: openWorkspace(database.db, {}),
      clients: { broadcast: (event) => heard.push(event) },
    },
    { now: () => clock, timers: false },
  );
}

beforeEach(() => {
  database = openDatabase(':memory:');
  heard = [];
  clock = new Date('2026-12-11T13:50:00.000Z');
  start();
});
afterEach(async () => {
  await feature.close?.();
  database.close();
});

/** Calls a handler the way the server does: params through the contract. */
async function call<M extends Method>(
  method: M,
  params?: RpcInput<M>,
): Promise<RpcResult<M>> {
  const parsed = RpcMethods[method].params.parse(params) as RpcParams<M>;
  const handler: (
    params: RpcParams<M>,
    connection: never,
  ) => RpcResult<M> | Promise<RpcResult<M>> = feature.handlers[method];
  return handler(parsed, undefined as never);
}

const take = async () =>
  (await call('calendars.takeAlerts')).map((event) => event.title);
const dueEvents = () =>
  heard.filter((event) => event.event === 'calendars.alertsDue').length;

interface FeedEvent {
  uid: string;
  title: string;
  /** `YYYYMMDDTHHMMSSZ`, or `YYYYMMDD` for an all-day event. */
  start: string;
  end: string;
  lines?: string[];
}

/** Subscribes to a calendar holding `events`, as a fetch would keep them. */
async function subscribe(
  events: FeedEvent[],
  name = 'Work',
  url = 'https://example.com/work.ics',
): Promise<string> {
  const store = feature.agentTools.calendars.store;
  const id = store.list().find((c) => c.name === name)?.id ?? store.add(url).id;
  await refetch(id, events, name);
  return id;
}

async function refetch(
  id: string,
  events: FeedEvent[],
  name = 'Work',
): Promise<void> {
  const text = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `X-WR-CALNAME:${name}`,
    ...events.flatMap((event) => [
      'BEGIN:VEVENT',
      `UID:${event.uid}`,
      `SUMMARY:${event.title}`,
      event.start.length === 8
        ? `DTSTART;VALUE=DATE:${event.start}`
        : `DTSTART:${event.start}`,
      event.end.length === 8
        ? `DTEND;VALUE=DATE:${event.end}`
        : `DTEND:${event.end}`,
      ...(event.lines ?? []),
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ].join('\r\n');
  const parsed = await parseCalendar(text, {
    from: new Date('2026-12-01T00:00:00Z'),
    to: new Date('2027-01-01T00:00:00Z'),
  });
  feature.agentTools.calendars.store.saveFetch(id, parsed);
}

const review: FeedEvent = {
  uid: 'review',
  title: 'Design review',
  start: '20261211T140000Z',
  end: '20261211T150000Z',
  lines: ['LOCATION:https://zoom.us/j/123456789'],
};

describe('meeting notifications', () => {
  it('hands out a meeting five minutes before it starts, once', async () => {
    await subscribe([review]);
    feature.alerts.check();
    expect(dueEvents()).toBe(0);
    expect(await take()).toEqual([]);

    clock = new Date('2026-12-11T13:55:00.000Z');
    feature.alerts.check();
    expect(dueEvents()).toBe(1);
    const [alert] = await call('calendars.takeAlerts');
    expect(alert).toMatchObject({
      title: 'Design review',
      start: '2026-12-11T14:00:00.000Z',
      callUrl: 'https://zoom.us/j/123456789',
    });
    expect(await take()).toEqual([]);
    feature.alerts.check();
    expect(dueEvents()).toBe(1);
  });

  it('follows the lead time the user picks, and none when off', async () => {
    expect(await call('calendars.alertSetting')).toEqual({ minutes: 5 });
    await subscribe([review]);
    await call('calendars.setAlertSetting', { minutes: 15 });
    expect(heard).toContainEqual({
      type: 'event',
      event: 'calendars.alertSettingChanged',
      data: { minutes: 15 },
    });
    // Changing it checks at once: the meeting is within 15 minutes.
    expect(dueEvents()).toBe(1);

    await call('calendars.setAlertSetting', { minutes: null });
    clock = new Date('2026-12-11T13:59:00.000Z');
    feature.alerts.check();
    expect(dueEvents()).toBe(1);
    expect(await take()).toEqual([]);

    // The choice outlives a restart.
    await feature.close?.();
    start();
    expect(await call('calendars.alertSetting')).toEqual({ minutes: null });
    await call('calendars.setAlertSetting', { minutes: 1 });
    expect(await take()).toEqual(['Design review']);
  });

  it('refuses a lead time not on the list', () => {
    const params = RpcMethods['calendars.setAlertSetting'].params;
    expect(params.safeParse({ minutes: 7 }).success).toBe(false);
    expect(params.safeParse({ minutes: 'off' }).success).toBe(false);
  });

  it('leaves out all-day events and hidden calendars', async () => {
    await subscribe([
      { uid: 'trip', title: 'Trip', start: '20261211', end: '20261212' },
    ]);
    const other = await subscribe(
      [{ ...review, uid: 'standup', title: 'Standup' }],
      'Team',
      'https://example.com/team.ics',
    );
    await call('calendars.update', { id: other, shown: false });
    clock = new Date('2026-12-11T13:58:00.000Z');
    feature.alerts.check();
    expect(dueEvents()).toBe(0);
    expect(await take()).toEqual([]);
  });

  it("leaves out meetings the user declined, not others' declines", async () => {
    database.db
      .insert(mailAccounts)
      .values({ host: 'imap.example.com', port: 993, user: 'Me@Example.com' })
      .run();
    const declined = (address: string) =>
      `ATTENDEE;PARTSTAT=DECLINED:mailto:${address}`;
    await subscribe([
      {
        ...review,
        uid: 'a',
        title: 'Declined by me',
        lines: [declined('me@example.com')],
      },
      {
        ...review,
        uid: 'b',
        title: 'Declined by Bob',
        lines: [declined('bob@example.com')],
      },
    ]);
    // Google names a person's own calendar after their address.
    await subscribe(
      [
        {
          ...review,
          uid: 'c',
          title: 'Declined on Google',
          lines: [declined('ME@gmail.com')],
        },
      ],
      'me@gmail.com',
      'https://example.com/google.ics',
    );
    // A colleague's calendar, named after them, says nothing of the user's.
    await subscribe(
      [
        {
          ...review,
          uid: 'd',
          title: 'Bob is off',
          lines: [declined('bob@example.com')],
        },
      ],
      'bob@example.com',
      'https://example.com/bob.ics',
    );
    clock = new Date('2026-12-11T13:56:00.000Z');
    expect(await take()).toEqual(['Declined by Bob']);
    // Declined ones count as handed out, so the host stops telling.
    feature.alerts.check();
    expect(dueEvents()).toBe(0);
  });

  it('still notifies a meeting that began moments ago, not one long started', async () => {
    await subscribe([
      review,
      {
        uid: 'early',
        title: 'Early',
        start: '20261211T134000Z',
        end: '20261211T150000Z',
      },
      {
        uid: 'over',
        title: 'Over',
        start: '20261211T135500Z',
        end: '20261211T135800Z',
      },
    ]);
    clock = new Date('2026-12-11T14:06:00.000Z');
    expect(await take()).toEqual(['Design review']);
  });

  it('notifies once across a restart, and again when the meeting moves', async () => {
    const id = await subscribe([review]);
    clock = new Date('2026-12-11T13:56:00.000Z');
    expect(await take()).toEqual(['Design review']);
    await feature.close?.();
    start();
    feature.alerts.check();
    expect(dueEvents()).toBe(0);
    expect(await take()).toEqual([]);

    await refetch(id, [
      { ...review, start: '20261211T140500Z', end: '20261211T150000Z' },
    ]);
    clock = new Date('2026-12-11T14:01:00.000Z');
    expect(await take()).toEqual(['Design review']);
  });

  it('forgets notifications handed out days ago', async () => {
    await subscribe([review]);
    clock = new Date('2026-12-11T13:56:00.000Z');
    await take();
    expect(database.db.select().from(calendarAlerts).all()).toHaveLength(1);
    clock = new Date('2026-12-14T13:56:00.000Z');
    await take();
    expect(database.db.select().from(calendarAlerts).all()).toHaveLength(0);
  });
});
