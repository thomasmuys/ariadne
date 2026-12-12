import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { agentRuns } from '../db/schema.ts';
import { ActorOrigin, AGENT_ORIGIN, AI_ORIGIN } from '../origins.ts';
import { addText } from '../page-edit.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { ProjectActivity } from './store.ts';

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let projects: ProjectStore;
let activity: ProjectActivity;
let projectId: string;

const PAUSE = 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-10T09:00:00.000Z'));
  database = openDatabase(':memory:');
  pages = new PageStore(database.db, { versionPauseMs: PAUSE });
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  activity = new ProjectActivity(database.db);
  projectId = projects.create('Game', '', []).id;
});
afterEach(() => {
  database.close();
  vi.useRealTimers();
});

/** Moves the clock to `iso`. */
const at = (iso: string) => vi.setSystemTime(new Date(iso));

/** Edits page `id` as `origin` and lets its version save. */
function edit(id: string, words: string, origin?: unknown) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  const before = Y.encodeStateVector(doc);
  addText(doc, words, 'end');
  pages.applyUpdate(id, Y.encodeStateAsUpdate(doc, before), origin);
  doc.destroy();
  vi.advanceTimersByTime(PAUSE);
}

function finish(id: string, origin?: unknown) {
  tasks.move(id, { status: 'done', index: 0 }, origin);
}

function addRun(fields: {
  id: string;
  title: string;
  status: 'running' | 'done' | 'failed';
  endedAt: string | null;
  project?: string | null;
}) {
  database.db
    .insert(agentRuns)
    .values({
      id: fields.id,
      projectId: fields.project === undefined ? projectId : fields.project,
      folder: '/game',
      title: fields.title,
      harness: 'codex',
      permissionMode: 'ask',
      status: fields.status,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      endedAt: fields.endedAt,
    })
    .run();
}

const RUN_A = '00000000-0000-4000-8000-00000000000a';
const RUN_B = '00000000-0000-4000-8000-00000000000b';

describe('project activity', () => {
  it('lists pages changed, tasks finished and runs ended, newest first, with who did each', () => {
    const page = pages.create(null, 'Design', undefined, projectId);
    const task = tasks.create('Fix the jump', 'todo', undefined, {
      projectId,
    });
    at('2026-12-10T10:00:00.000Z');
    edit(page.id, 'One');
    at('2026-12-10T11:00:00.000Z');
    finish(task.id, new ActorOrigin({ kind: 'assistant' }));
    addRun({
      id: RUN_A,
      title: 'Add tests',
      status: 'done',
      endedAt: '2026-12-10T12:00:00.000Z',
    });

    const { entries, more } = activity.list({ projectId });
    expect(more).toBe(false);
    expect(entries.map((entry) => [entry.at, entry.actor, entry.item])).toEqual(
      [
        [
          '2026-12-10T12:00:00.000Z',
          { kind: 'agent', name: 'Codex', runId: RUN_A },
          { kind: 'run', runId: RUN_A, title: 'Add tests', status: 'done' },
        ],
        [
          '2026-12-10T11:00:00.000Z',
          { kind: 'assistant' },
          {
            kind: 'task',
            taskId: task.id,
            key: task.key,
            title: 'Fix the jump',
          },
        ],
        [
          '2026-12-10T10:00:01.000Z',
          { kind: 'user' },
          { kind: 'page', pageId: page.id, title: 'Design', versions: 1 },
        ],
      ],
    );
  });

  it('groups a page’s versions by who made them and the user’s day', () => {
    const page = pages.create(null, 'Design', undefined, projectId);
    // 23:30 in Brussels on the 9th, then 00:30 and 08:00 on the 10th.
    at('2026-12-09T22:30:00.000Z');
    edit(page.id, 'One');
    at('2026-12-09T23:30:00.000Z');
    edit(page.id, 'Two');
    at('2026-12-10T07:00:00.000Z');
    edit(page.id, 'Three');
    edit(page.id, 'By an agent', AGENT_ORIGIN);
    edit(page.id, 'By the assistant', AI_ORIGIN);

    const shown = (utcOffsetMinutes: number) =>
      activity
        .list({ projectId, utcOffsetMinutes })
        .entries.map((entry) => [
          entry.actor.kind,
          entry.item.kind === 'page' ? entry.item.versions : 0,
        ]);
    expect(shown(60)).toEqual([
      ['assistant', 1],
      ['agent', 1],
      ['user', 2],
      ['user', 1],
    ]);
    // In UTC all three of the user's fall on different days but the last two.
    expect(shown(0)).toEqual([
      ['assistant', 1],
      ['agent', 1],
      ['user', 1],
      ['user', 2],
    ]);
  });

  it('keeps the whole 25-hour Brussels day together across Show older', () => {
    const plan = pages.create(null, 'Plan', undefined, projectId);
    const notes = pages.create(null, 'Notes', undefined, projectId);
    at('2026-10-24T21:45:00Z'); // 23:45 on Saturday
    edit(plan.id, 'Saturday');
    at('2026-10-24T22:01:00Z'); // 00:01 on Sunday, still UTC+2
    edit(plan.id, 'Early');
    at('2026-10-24T22:05:00Z');
    edit(notes.id, 'Notes');
    at('2026-10-25T22:45:00Z'); // 23:45 on Sunday, now UTC+1
    edit(plan.id, 'Late');
    at('2026-10-25T23:15:00Z'); // 00:15 on Monday
    edit(plan.id, 'Monday');

    const query = { projectId, timeZone: 'Europe/Brussels' };
    const { entries, more } = activity.list({ ...query, limit: 3 });
    expect(entries.map(({ id, item }) => [id, item])).toMatchObject([
      [`page:${plan.id}:user:2026-10-26`, { versions: 1 }],
      [`page:${plan.id}:user:2026-10-25`, { versions: 2 }],
      [`page:${notes.id}:user:2026-10-25`, { versions: 1 }],
    ]);
    expect(more).toBe(true);
    // The late Plan edit is over 24 hours after the Notes cursor.
    expect(activity.list({ ...query, before: entries.at(-1) })).toMatchObject({
      entries: [
        { id: `page:${plan.id}:user:2026-10-24`, item: { versions: 1 } },
      ],
      more: false,
    });
  });

  it('leaves out other projects, the trash, open tasks and runs still working', () => {
    const other = projects.create('Other', '', []).id;
    const elsewhere = pages.create(null, 'Elsewhere', undefined, other);
    const trashed = pages.create(null, 'Old', undefined, projectId);
    edit(elsewhere.id, 'One');
    edit(trashed.id, 'One');
    pages.delete(trashed.id);
    const open = tasks.create('Still open', 'todo', undefined, { projectId });
    tasks.move(open.id, { status: 'doing', index: 0 });
    const gone = tasks.create('Gone', 'todo', undefined, { projectId });
    finish(gone.id);
    tasks.trash.put([gone.id]);
    addRun({ id: RUN_A, title: 'Working', status: 'running', endedAt: null });
    addRun({
      id: RUN_B,
      title: 'Elsewhere',
      status: 'done',
      endedAt: '2026-12-10T12:00:00.000Z',
      project: other,
    });

    expect(activity.list({ projectId })).toEqual({ entries: [], more: false });
  });

  it('pages through older entries without skipping or repeating any', () => {
    const made = [];
    for (let i = 0; i < 7; i += 1) {
      const task = tasks.create(`Task ${i}`, 'todo', undefined, { projectId });
      at(`2026-12-0${i + 1}T10:00:00.000Z`);
      finish(task.id);
      made.push(task.key);
    }
    // Two at the very same moment: the id breaks the tie.
    const twin = tasks.create('Twin', 'todo', undefined, { projectId });
    finish(twin.id);
    made.push(twin.key);

    const keys: string[] = [];
    let before;
    for (;;) {
      const { entries, more } = activity.list({ projectId, before, limit: 3 });
      keys.push(
        ...entries.map((entry) =>
          entry.item.kind === 'task' ? entry.item.key : '',
        ),
      );
      if (!more) break;
      before = entries.at(-1);
    }
    expect(keys).toEqual([...made].reverse());
  });

  it('pages through page changes whole, even when a day’s edits span the cursor', () => {
    const plan = pages.create(null, 'Plan', undefined, projectId);
    const notes = pages.create(null, 'Notes', undefined, projectId);
    at('2026-12-10T10:00:00.000Z');
    edit(plan.id, 'Morning');
    at('2026-12-10T12:00:00.000Z');
    edit(notes.id, 'Noon');
    at('2026-12-10T14:00:00.000Z');
    edit(plan.id, 'Afternoon');

    const seen: [string, number][] = [];
    let before;
    for (;;) {
      const { entries, more } = activity.list({ projectId, before, limit: 1 });
      for (const { item } of entries)
        if (item.kind === 'page') seen.push([item.title, item.versions]);
      if (!more) break;
      before = entries.at(-1);
    }
    expect(seen).toEqual([
      ['Plan', 2],
      ['Notes', 1],
    ]);
  });

  it('keeps to the days asked for, and says when older entries are left', () => {
    const old = tasks.create('Old', 'todo', undefined, { projectId });
    at('2026-12-01T10:00:00.000Z');
    finish(old.id);

    const recent = { projectId, since: '2026-12-03T00:00:00.000Z' };
    expect(activity.list(recent)).toEqual({ entries: [], more: true });

    const fresh = tasks.create('Fresh', 'todo', undefined, { projectId });
    at('2026-12-05T10:00:00.000Z');
    finish(fresh.id);
    const { entries, more } = activity.list(recent);
    expect(entries.map((entry) => entry.item)).toMatchObject([
      { title: 'Fresh' },
    ]);
    expect(more).toBe(true);
    // A time written without milliseconds reads the same.
    expect(
      activity.list({ projectId, since: '2026-12-05T10:00:00Z' }).entries,
    ).toHaveLength(1);
  });

  it('names the project a page is in, for live updates', () => {
    const page = pages.create(null, 'Design', undefined, projectId);
    const loose = pages.create(null, 'Loose');
    expect(activity.projectOfPage(page.id)).toBe(projectId);
    expect(activity.projectOfPage(loose.id)).toBeUndefined();
  });
});
