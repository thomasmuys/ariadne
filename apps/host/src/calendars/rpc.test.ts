import {
  PAGE_CONTENT_FIELD,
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
import * as Y from 'yjs';
import { openDatabase } from '../db/index.ts';
import { fromMarkdown } from '../markdown/parse.ts';
import { toMarkdown } from '../markdown/write.ts';
import { WebFetcher } from '../web-fetch.ts';
import { openWorkspace, type Workspace } from '../workspace.ts';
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
    'ATTENDEE;CN=Ada Lovelace:mailto:ada@example.com',
    'ATTENDEE:mailto:bob@example.com',
    'ORGANIZER;CN=Ada Lovelace:mailto:ada@example.com',
    'DESCRIPTION:Bring the mock-ups.',
    'LOCATION:https://zoom.us/j/123456789',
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
let workspace: Workspace;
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
  workspace = openWorkspace(opened.db, {});
  heard = [];
  feature = calendarFeature(
    {
      db: opened.db,
      workspace,
      clients: { broadcast: (event) => heard.push(event) },
    },
    { web: new WebFetcher({ userAgent: 'test', allowAddress: () => true }) },
  );
});

afterEach(async () => {
  await feature.close?.();
  opened.close();
  await new Promise((resolve) => server.close(resolve));
});

describe('calendars.search', () => {
  it('matches word prefixes across the invitation and tracks refreshes and removal', async () => {
    pages['/work'] = { status: 200, body: feed('Work', 'Café review') };
    const { id } = await call('calendars.add', { url: base + '/work' });
    const search = (query: string) => call('calendars.search', { query });
    const hits = await search('cafe zoo bri');
    expect(hits).toEqual([
      {
        calendarId: id,
        id: 'review',
        title: 'Café review',
        location: 'https://zoom.us/j/123456789',
        callUrl: 'https://zoom.us/j/123456789',
        start: day(1).date + 'T09:00:00.000Z',
        end: day(1).date + 'T10:00:00.000Z',
        allDay: false,
      },
    ]);
    expect(await search('cafe missing')).toEqual([]);
    expect(await search('***')).toEqual([]);
    pages['/work'] = { status: 500, body: '' };
    await call('calendars.refresh');
    expect(await search('review')).toEqual(hits);
    pages['/work'] = { status: 200, body: feed('Work', 'Planning') };
    await call('calendars.refresh');
    expect(await search('review')).toEqual([]);
    expect(await search('plan')).toHaveLength(1);
    await call('calendars.remove', { id });
    expect(await search('plan')).toEqual([]);
  });

  it('chooses the next match per series and calendar before limiting, then the most recent past', async () => {
    const body = feed('Work', 'Review')
      .replace(
        'UID:review',
        'UID:team/review\r\nRRULE:FREQ=DAILY;INTERVAL=3;COUNT=4',
      )
      .replaceAll(day(1).ics, day(-4).ics);
    pages['/a'] = pages['/b'] = { status: 200, body };
    await call('calendars.add', { url: base + '/a' });
    const other = await call('calendars.add', { url: base + '/b' });
    const hits = await call('calendars.search', { query: 'review' });
    expect(hits.map((hit) => hit.start)).toEqual(
      Array(2).fill(day(2).date + 'T09:00:00.000Z'),
    );
    expect(new Set(hits.map((hit) => hit.calendarId)).size).toBe(2);
    await call('calendars.remove', { id: other.id });
    pages['/past'] = {
      status: 200,
      body: feed('Old', 'Previous')
        .replaceAll(day(1).ics, day(-3).ics)
        .replaceAll(day(3).ics, day(-8).ics)
        .replaceAll(day(5).ics, day(-7).ics),
    };
    await call('calendars.add', { url: base + '/past' });
    const all = await call('calendars.search', { query: '', limit: 3 });
    expect(all.map((e) => e.title)).toEqual(['Review', 'Trip', 'Previous']);
    const past = await call('calendars.search', {
      query: 'review',
      before: day(0).date + 'T00:00:00Z',
    });
    expect(past.map((e) => e.start)).toEqual([day(-1).date + 'T09:00:00.000Z']);
    const later = await call('calendars.search', {
      query: 'review',
      after: day(3).date + 'T00:00:00Z',
    });
    expect(later.map((e) => e.start)).toEqual([day(5).date + 'T09:00:00.000Z']);
  });

  it('treats a whole day as local and keeps the lower date bound only', async () => {
    pages['/work'] = { status: 200, body: feed('Work', 'Review') };
    await call('calendars.add', { url: base + '/work' });
    const midnight = new Date(day(3).date + 'T00:00:00').toISOString();
    expect(
      await call('calendars.search', { query: 'trip', before: midnight }),
    ).toEqual([]);
    expect(
      await call('calendars.search', { query: 'trip', after: midnight }),
    ).toMatchObject([{ allDay: true, start: day(3).date }]);
  });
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
    expect(events[0]?.callUrl).toBe('https://zoom.us/j/123456789');
    // The list leaves descriptions out; one event's details have them.
    expect(events[0]).not.toHaveProperty('description');
    expect(
      await call('calendars.event', {
        calendarId: added.id,
        eventId: 'review',
      }),
    ).toMatchObject({
      title: 'Design review',
      description: 'Bring the mock-ups.',
      organizer: 'Ada Lovelace',
      callUrl: 'https://zoom.us/j/123456789',
    });
    expect(
      await call('calendars.event', { calendarId: added.id, eventId: 'gone' }),
    ).toBeNull();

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
      workspace,
      clients: { broadcast: () => undefined },
    });
    pages['/work.ics'] = { status: 200, body: feed('Work', 'Design review') };
    const added = await call('calendars.add', {
      url: `${base}/work.ics`,
    });
    expect(added.problem).toMatch(/only fetches calendars from the internet/);
  });
});

/** A page's text as Markdown. */
function markdownOf(id: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, workspace.pages.load(id));
  const text = toMarkdown(doc);
  doc.destroy();
  return text;
}

describe('meeting notes', () => {
  async function review() {
    pages['/work.ics'] = { status: 200, body: feed('Work', 'Design review') };
    await call('calendars.add', { url: `${base}/work.ics` });
    const events = await call('calendars.events', {
      from: day(0).date,
      to: day(6).date,
    });
    const event = events.find((e) => e.title === 'Design review');
    if (!event) throw new Error('No review event');
    return event;
  }

  it('makes a page from the meeting template, links it and opens it again', async () => {
    const event = await review();
    expect(event.attendees).toEqual(['Ada Lovelace', 'bob@example.com']);
    expect(event.notePageId).toBeNull();
    heard = [];

    const first = await call('calendars.meetingNote', {
      calendarId: event.calendarId,
      eventId: event.id,
      timeZone: 'Europe/Brussels',
    });
    expect(first.created).toBe(true);
    const when = new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })
      .format(new Date(`${day(1).date}T12:00:00Z`))
      .replace(',', '');
    expect(first.page.title).toBe(`Design review, ${when}`);
    const parent = workspace.pages
      .list()
      .find((page) => page.id === first.page.parentId);
    expect(parent?.title).toBe('Meetings');
    // 09:00 UTC is 10:00 in Brussels, in winter and summer alike an hour on.
    const text = markdownOf(first.page.id);
    expect(text).toMatch(/^\*\*Date:\*\* .+, 1[01]:00 to 1[12]:00$/m);
    expect(text).toContain(`**Date:** ${when}`);
    expect(text).toContain('**Attendees:** Ada Lovelace, bob@example.com');
    expect(text).toContain('## Agenda');
    expect(heard.some((e) => e.event === 'calendars.changed')).toBe(true);

    const [linked] = await call('calendars.events', {
      from: day(1).date,
      to: day(1).date,
    });
    expect(linked?.notePageId).toBe(first.page.id);

    const second = await call('calendars.meetingNote', {
      calendarId: event.calendarId,
      eventId: event.id,
      timeZone: 'Europe/Brussels',
    });
    expect(second).toMatchObject({
      created: false,
      page: { id: first.page.id },
    });
  });

  it('keeps the link through a fetch and makes a new note once the old one is in the trash', async () => {
    const event = await review();
    const params = {
      calendarId: event.calendarId,
      eventId: event.id,
      timeZone: 'UTC',
    };
    const first = await call('calendars.meetingNote', params);
    await call('calendars.refresh');
    expect((await call('calendars.meetingNote', params)).page.id).toBe(
      first.page.id,
    );

    workspace.pages.delete(first.page.id);
    const [shown] = await call('calendars.events', {
      from: day(1).date,
      to: day(1).date,
    });
    expect(shown?.notePageId).toBeNull();
    const again = await call('calendars.meetingNote', params);
    expect(again.created).toBe(true);
    expect(again.page.id).not.toBe(first.page.id);
  });

  it("uses the user's own Meeting notes template, adding the lines it lacks", async () => {
    const event = await review();
    const template = workspace.pages.create(null, 'meeting  NOTES');
    workspace.pages.setTemplate(template.id, true);
    const doc = new Y.Doc();
    doc
      .getXmlFragment(PAGE_CONTENT_FIELD)
      .insert(0, fromMarkdown('## Our notes'));
    workspace.pages.applyUpdate(template.id, Y.encodeStateAsUpdate(doc));
    doc.destroy();

    const { page } = await call('calendars.meetingNote', {
      calendarId: event.calendarId,
      eventId: event.id,
      timeZone: 'UTC',
    });
    expect(markdownOf(page.id)).toMatch(
      /^\*\*Date:\*\* .+, 09:00 to 10:00\n\n\*\*Attendees:\*\* Ada Lovelace, bob@example\.com\n\n## Our notes$/,
    );
  });

  it('refuses an unknown time zone and an event the calendar dropped', async () => {
    const event = await review();
    await expect(
      call('calendars.meetingNote', {
        calendarId: event.calendarId,
        eventId: event.id,
        timeZone: 'Mars/Olympus',
      }),
    ).rejects.toThrow(/Unknown time zone/);
    await expect(
      call('calendars.meetingNote', {
        calendarId: event.calendarId,
        eventId: 'gone',
        timeZone: 'UTC',
      }),
    ).rejects.toThrow(/no longer in the calendar/);
  });
});
