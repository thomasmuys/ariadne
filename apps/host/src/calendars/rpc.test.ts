import {
  RpcMethods,
  type HostEvent,
  type RpcInput,
  type RpcMethodName,
  type RpcParams,
  type RpcResult,
} from '@ariadne/contracts';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../db/index.ts';
import { WebFetcher } from '../web-fetch.ts';
import { calendarFeature } from './rpc.ts';

/** A day `days` from today, as ICS writes it (`20261210`) and as a date. */
function day(days: number) {
  const date = new Date(Date.now() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return { ics: date.replaceAll('-', ''), date };
}

const feed = (name: string, title: string) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `X-WR-CALNAME:${name}`,
    'BEGIN:VEVENT',
    'UID:review',
    `SUMMARY:${title}`,
    `DTSTART:${day(1).ics}T090000Z`,
    `DTEND:${day(1).ics}T100000Z`,
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:trip',
    'SUMMARY:Trip',
    `DTSTART;VALUE=DATE:${day(3).ics}`,
    `DTEND;VALUE=DATE:${day(5).ics}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

/** What the stand-in calendar site answers, by path. */
let pages: Record<string, { status: number; body: string }>;
/** While set, the site waits for it before it answers. */
let gate: Promise<void> | undefined;
let server: Server;
let base: string;
let opened: ReturnType<typeof openDatabase>;
let heard: HostEvent[];
let feature: ReturnType<typeof calendarFeature>;

type Method = Extract<RpcMethodName, `calendars.${string}`>;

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
  // Calendar handlers never look at the connection.
  return handler(parsed, undefined as never);
}

beforeEach(async () => {
  pages = {};
  gate = undefined;
  server = createServer((request, response) => {
    void (gate ?? Promise.resolve()).then(() => {
      const page = pages[request.url ?? ''] ?? { status: 404, body: '' };
      response.writeHead(page.status, { 'content-type': 'text/calendar' });
      response.end(page.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  opened = openDatabase(':memory:');
  heard = [];
  feature = calendarFeature(
    { db: opened.db, clients: { broadcast: (event) => heard.push(event) } },
    { web: new WebFetcher({ userAgent: 'test', allowAddress: () => true }) },
  );
});

afterEach(async () => {
  await feature.close?.();
  opened.close();
  await new Promise((resolve) => server.close(resolve));
});

describe('calendars', () => {
  it("adds an Outlook link, names it from the feed and lists this week's events", async () => {
    pages['/work.ics'] = { status: 200, body: feed('Work', 'Design review') };
    const added = await call('calendars.add', {
      url: `${base}/work.ics`,
    });
    expect(added).toMatchObject({
      name: 'Work',
      site: '127.0.0.1',
      hasLink: true,
      color: 'red',
      shown: true,
      problem: null,
    });
    expect(added.syncedAt).not.toBeNull();
    expect(heard.some((e) => e.event === 'calendars.changed')).toBe(true);

    const events = await call('calendars.events', {
      from: day(0).date,
      to: day(6).date,
    });
    expect(events.map((e) => [e.title, e.allDay, e.start, e.end])).toEqual([
      [
        'Design review',
        false,
        `${day(1).date}T09:00:00.000Z`,
        `${day(1).date}T10:00:00.000Z`,
      ],
      ['Trip', true, day(3).date, day(5).date],
    ]);
    expect(events[0]?.calendarId).toBe(added.id);

    // A week that ended before the trip has nothing.
    expect(
      await call('calendars.events', { from: day(10).date, to: day(16).date }),
    ).toEqual([]);
  });

  it('gives the second calendar its own colour and refuses the same link twice', async () => {
    pages['/a.ics'] = { status: 200, body: feed('A', 'One') };
    pages['/b.ics'] = { status: 200, body: feed('B', 'Two') };
    await call('calendars.add', { url: `${base}/a.ics` });
    const second = await call('calendars.add', {
      url: `${base}/b.ics`,
    });
    expect(second.color).toBe('orange');
    await expect(
      call('calendars.add', { url: `${base}/a.ics` }),
    ).rejects.toThrow('already added');
  });

  it('keeps the last events when a fetch fails, and says why', async () => {
    pages['/work.ics'] = { status: 200, body: feed('Work', 'Design review') };
    const { id } = await call('calendars.add', {
      url: `${base}/work.ics`,
    });
    pages['/work.ics'] = { status: 401, body: '' };
    const [after] = await call('calendars.refresh');
    expect(after?.problem).toMatch(/refused the link \(401\)/);
    const events = await call('calendars.events', {
      from: day(0).date,
      to: day(6).date,
    });
    expect(events.map((e) => e.calendarId)).toEqual([id, id]);
  });

  it('says so when the link returns a web page instead of a calendar', async () => {
    pages['/login'] = { status: 200, body: '<html>Sign in</html>' };
    const added = await call('calendars.add', {
      url: `${base}/login`,
    });
    expect(added).toMatchObject({
      problem: 'The link did not return a calendar.',
      syncedAt: null,
    });
  });

  it('renames, recolours and hides a calendar, then removes it with its events', async () => {
    pages['/work.ics'] = { status: 200, body: feed('Work', 'Design review') };
    const { id } = await call('calendars.add', {
      url: `${base}/work.ics`,
    });
    const updated = await call('calendars.update', {
      id,
      name: '  Office  ',
      color: 'teal',
      shown: false,
    });
    expect(updated).toMatchObject({
      name: 'Office',
      color: 'teal',
      shown: false,
    });
    // A later fetch keeps the user's name.
    await call('calendars.refresh');
    expect((await call('calendars.list'))[0]?.name).toBe('Office');

    await call('calendars.remove', { id });
    expect(await call('calendars.list')).toEqual([]);
    expect(
      await call('calendars.events', { from: day(0).date, to: day(6).date }),
    ).toEqual([]);
  });

  it('drops a fetch that lands after its calendar was removed', async () => {
    pages['/work.ics'] = { status: 200, body: feed('Work', 'Design review') };
    const { id } = await call('calendars.add', { url: `${base}/work.ics` });
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    const refreshing = call('calendars.refresh');
    await call('calendars.remove', { id });
    open();
    expect(await refreshing).toEqual([]);
    expect(
      await call('calendars.events', { from: day(0).date, to: day(6).date }),
    ).toEqual([]);
  });

  it("waits for a restored calendar's link and fetches once it is pasted", async () => {
    pages['/work.ics'] = { status: 200, body: feed('Work', 'Design review') };
    const { id } = await call('calendars.add', { url: `${base}/work.ics` });
    // As a restore on another computer leaves it: backups hold no links.
    opened.db.$client.prepare("UPDATE calendars SET url = ''").run();
    pages['/work.ics'] = { status: 200, body: feed('Work', 'Retro') };

    const [waiting] = await call('calendars.refresh');
    expect(waiting).toMatchObject({ name: 'Work', hasLink: false, site: '' });

    const linked = await call('calendars.update', {
      id,
      url: `${base}/work.ics`,
    });
    expect(linked).toMatchObject({ hasLink: true, site: '127.0.0.1' });
    const events = await call('calendars.events', {
      from: day(0).date,
      to: day(6).date,
    });
    expect(events.map((e) => e.title)).toEqual(['Retro', 'Trip']);
  });

  it('drops the answer from a link replaced while it was fetched', async () => {
    pages['/old.ics'] = { status: 200, body: feed('Old', 'Old event') };
    const { id } = await call('calendars.add', { url: `${base}/old.ics` });
    pages['/old.ics'] = { status: 200, body: feed('Old', 'Stale event') };
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    const refreshing = call('calendars.refresh');
    // The new link has nothing yet: only its own answer may count.
    const linking = call('calendars.update', { id, url: `${base}/new.ics` });
    open();
    await refreshing;
    expect((await linking).problem).toMatch(/no calendar at this link/);
    const events = await call('calendars.events', {
      from: day(0).date,
      to: day(6).date,
    });
    expect(events.map((e) => e.title)).toEqual(['Old event', 'Trip']);
  });

  it('refuses a new link another calendar already has', async () => {
    pages['/a.ics'] = { status: 200, body: feed('A', 'One') };
    pages['/b.ics'] = { status: 200, body: feed('B', 'Two') };
    await call('calendars.add', { url: `${base}/a.ics` });
    const { id } = await call('calendars.add', { url: `${base}/b.ics` });
    await expect(
      call('calendars.update', { id, url: `${base}/a.ics` }),
    ).rejects.toThrow('already added');
  });

  it('takes webcal links and refuses anything else', () => {
    const params = RpcMethods['calendars.add'].params;
    expect(params.parse({ url: ' webcal://example.com/cal.ics ' })).toEqual({
      url: 'https://example.com/cal.ics',
    });
    expect(params.safeParse({ url: 'file:///etc/passwd' }).success).toBe(false);
    expect(params.safeParse({ url: 'Work calendar' }).success).toBe(false);
  });

  it('never fetches from this computer with the default fetcher', async () => {
    await feature.close?.();
    feature = calendarFeature({
      db: opened.db,
      clients: { broadcast: () => undefined },
    });
    pages['/work.ics'] = { status: 200, body: feed('Work', 'Design review') };
    const added = await call('calendars.add', {
      url: `${base}/work.ics`,
    });
    expect(added.problem).toMatch(/only fetches calendars from the internet/);
  });
});
