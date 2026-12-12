import type { Calendar, CalendarEvent } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarStore } from '../calendars/store.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { MAX_LATER_TASKS } from './mcp/upcoming.ts';
import { TaskStore } from './store.ts';

const work: Calendar = {
  id: '00000000-0000-4000-b000-000000000001',
  name: 'Work',
  site: 'outlook.office365.com',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: '2026-12-11T08:00:00.000Z',
  problem: null,
};
const hidden: Calendar = {
  ...work,
  id: '00000000-0000-4000-b000-000000000002',
  name: 'Hidden',
  shown: false,
};

const event = (
  title: string,
  start: string,
  end: string,
  calendarId = work.id,
): CalendarEvent => ({
  id: title,
  calendarId,
  title,
  location: '',
  attendees: [],
  allDay: !start.includes('T'),
  start,
  end,
  callUrl: null,
  notePageId: null,
});

/** An instant at a local time on a December day. */
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

let database: OpenedDatabase;
let tasks: TaskStore;
let projects: ProjectStore;
let client: Client;
let events: CalendarEvent[];
let store: CalendarStore;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Friday 11 December, at noon local time.
  vi.setSystemTime(new Date(2026, 11, 11, 12));
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  const pages = new PageStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  events = [];
  store = new CalendarStore(database.db);
  vi.spyOn(store, 'list').mockReturnValue([work, hidden]);
  vi.spyOn(store, 'events').mockImplementation(() => events);
  const server = workspaceServer({
    pages,
    tasks,
    projects,
    calendars: { store, alertSetting: vi.fn(), setAlertSetting: vi.fn() },
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  database.close();
  vi.useRealTimers();
});

async function upcoming(args: Record<string, unknown> = {}) {
  const result = (await client.callTool({
    name: 'list_upcoming',
    arguments: args,
  })) as { content: { text: string }[]; isError?: boolean };
  return result.content[0]?.text ?? '';
}

const due = (title: string, day: string, projectId: string | null = null) => {
  const task = tasks.create(title, 'todo', undefined, { projectId });
  return tasks.setFields(task.id, { dueDate: day });
};

it('search_events finds the same matching meetings as the calendar store', async () => {
  const { id } = store.add('https://example.com/team.ics');
  store.saveFetch(id, {
    name: 'Team',
    events: [
      {
        id: 'meeting',
        title: 'Review',
        location: 'Studio',
        description: 'Bring sketches',
        allDay: true,
        start: '2026-12-11',
        end: '2026-12-12',
        organizer: '',
        attendees: [],
        declinedBy: [],
        callUrl: null,
      },
    ],
  });
  const search = async (after: string) => {
    const result = await client.callTool({
      name: 'search_events',
      arguments: { query: 'sketch', after },
    });
    return result.content;
  };
  expect(await search('2026-12-11')).toEqual([
    { type: 'text', text: expect.stringContaining('Review') },
  ]);
  expect(await search('2026-12-12')).toEqual([{ type: 'text', text: '[]' }]);
});

describe('list_upcoming', () => {
  it('lists overdue tasks, each of the seven days with its events and tasks, then later by week', async () => {
    const late = due('Invoice', '2026-12-09');
    const demo = due('Demo build', '2026-12-12');
    const trailer = due('Trailer', '2027-01-06');
    events = [
      event('Standup', at(11, 9, 30), at(11, 10)),
      event('Offsite', '2026-12-14', '2026-12-16'),
      event('Secret', at(11, 11), at(11, 12), hidden.id),
    ];
    expect(await upcoming()).toBe(
      [
        'Today is Friday 2026-12-11.',
        '',
        'Overdue (not done):',
        `- ${late.key} [todo] Invoice {due: 2026-12-09} (id: ${late.id})`,
        '',
        'Friday 2026-12-11 (today):',
        'Events:',
        '- 09:30–10:00 Standup (Work)',
        '',
        'Saturday 2026-12-12:',
        'Tasks due:',
        `- ${demo.key} [todo] Demo build {due: 2026-12-12} (id: ${demo.id})`,
        '',
        'Sunday 2026-12-13:',
        'Nothing due.',
        '',
        'Monday 2026-12-14:',
        'Events:',
        '- all day Offsite (Work)',
        '',
        'Tuesday 2026-12-15:',
        'Events:',
        '- all day Offsite (Work)',
        '',
        'Wednesday 2026-12-16:',
        'Nothing due.',
        '',
        'Thursday 2026-12-17:',
        'Nothing due.',
        '',
        'Later:',
        'Due 2027-01-04 to 2027-01-10:',
        `- ${trailer.key} [todo] Trailer {due: 2027-01-06} (id: ${trailer.id})`,
      ].join('\n'),
    );
  });

  it("lists only a project's tasks when given one", async () => {
    const game = projects.create('Game');
    due('Elsewhere', '2026-12-12');
    const mine = due('Level 2', '2026-12-12', game.id);
    const text = await upcoming({ project: 'Game' });
    expect(text).toContain('Only tasks in Game are listed.');
    expect(text).toContain(`- ${mine.key} [todo] Level 2`);
    expect(text).not.toContain('Elsewhere');
  });

  it('caps Later and says how to list the rest', async () => {
    for (let i = 0; i < MAX_LATER_TASKS + 3; i++)
      due(`Task ${i}`, '2027-02-01');
    const text = await upcoming();
    expect(text).toContain(
      'And 3 more later: list_tasks with due later lists them (with some of the days above too).',
    );
  });

  it('leaves archived projects out of All projects', async () => {
    const old = projects.create('Old');
    projects.update(old.id, { archived: true });
    due('Shelved', '2026-12-12', old.id);
    expect(await upcoming()).not.toContain('Shelved');
    expect(await upcoming({ project: 'Old' })).toContain('Shelved');
  });

  it('says a timed event spanning days runs all day in between', async () => {
    events = [event('Hackathon', at(14, 15), at(16, 10))];
    const text = await upcoming();
    expect(text).toContain(
      'Monday 2026-12-14:\nEvents:\n- from 15:00 Hackathon (Work)',
    );
    expect(text).toContain(
      'Tuesday 2026-12-15:\nEvents:\n- all day Hackathon (Work)',
    );
    expect(text).toContain(
      'Wednesday 2026-12-16:\nEvents:\n- until 10:00 Hackathon (Work)',
    );
  });

  it("gives an event's call link, for the assistant to offer", async () => {
    events = [
      {
        ...event('Sync', at(14, 9), at(14, 10)),
        callUrl: 'https://meet.google.com/abc-defg-hij',
      },
    ];
    expect(await upcoming()).toContain(
      '- 09:00–10:00 Sync (Work), call: https://meet.google.com/abc-defg-hij',
    );
  });

  it('starts the first later week after the seven days', async () => {
    due('Weekend', '2026-12-19');
    expect(await upcoming()).toContain('Due 2026-12-18 to 2026-12-20:');
  });
});
