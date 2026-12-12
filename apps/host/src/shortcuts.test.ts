import { MAX_RECENT, RecentTarget } from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { PageStore } from './pages.ts';
import { RpcError } from './rpc.ts';
import { ConversationStore } from './conversations/store.ts';
import { ShortcutStore, type ShortcutChange } from './shortcuts.ts';
import { TaskStore } from './tasks/store.ts';

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let store: ShortcutStore;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  store = new ShortcutStore(database.db);
});
afterEach(() => database.close());

const titles = (list: { title: string }[]) => list.map((item) => item.title);

/** A message in the inbox, as a sync stores it; returns its id as text. */
function addMessage(subject: string, uid: number): string {
  const { lastInsertRowid } = database.db.$client
    .prepare(
      `INSERT INTO mail_messages (uid, from_name, from_address, subject, date, seen)
       VALUES (?, 'Ann', 'ann@example.com', ?, '2026-12-01T09:00:00.000Z', 0)`,
    )
    .run(uid, subject);
  return String(lastInsertRowid);
}

/** An agent run, as starting one stores it; returns its id. */
function addRun(title: string): string {
  const id = crypto.randomUUID();
  const now = '2026-12-01T09:00:00.000Z';
  database.db.$client
    .prepare(
      `INSERT INTO agent_runs
         (id, folder, title, permission_mode, status, created_at, updated_at)
       VALUES (?, '/tmp', ?, 'ask', 'done', ?, ?)`,
    )
    .run(id, title, now, now);
  return id;
}

describe('ShortcutStore', () => {
  it('keeps favourites in the order they were starred, pages and tasks alike', () => {
    const a = pages.create(null, 'A');
    const t = tasks.create('Task');
    const b = pages.create(null, 'B');
    store.star({ kind: 'page', id: b.id }, true);
    store.star({ kind: 'task', id: t.id }, true);
    const result = store.star({ kind: 'page', id: a.id }, true);
    expect(result.favourites).toEqual([
      { kind: 'page', id: b.id, title: 'B' },
      { kind: 'task', id: t.id, title: 'Task', key: t.key },
      { kind: 'page', id: a.id, title: 'A' },
    ]);

    // Starring again keeps the place; unstarring removes it.
    store.star({ kind: 'page', id: b.id }, true);
    expect(titles(store.list().favourites)).toEqual(['B', 'Task', 'A']);
    store.star({ kind: 'task', id: t.id }, false);
    expect(titles(store.list().favourites)).toEqual(['B', 'A']);
  });

  it('shows current titles and drops deleted items', () => {
    const a = pages.create(null, 'A');
    const child = pages.create(a.id, 'Child');
    const t = tasks.create('Task');
    store.star({ kind: 'page', id: child.id }, true);
    store.star({ kind: 'task', id: t.id }, true);
    store.opened({ kind: 'page', id: child.id });

    pages.rename(child.id, 'Renamed');
    expect(titles(store.list().favourites)).toEqual(['Renamed', 'Task']);

    pages.delete(a.id);
    tasks.delete(t.id);
    expect(store.list()).toEqual({ favourites: [], recent: [] });
  });

  it('keeps conversations in Favourites and Recent, renamed and deleted', () => {
    const chats = new ConversationStore(database.db, () => new Date());
    const id = crypto.randomUUID();
    chats.create(id, 'Combat ideas');
    const page = pages.create(null, 'Page');
    store.opened({ kind: 'conversation', id });
    store.opened({ kind: 'page', id: page.id });
    store.star({ kind: 'conversation', id }, true);
    expect(store.list()).toEqual({
      favourites: [{ kind: 'conversation', id, title: 'Combat ideas' }],
      recent: [
        { kind: 'page', id: page.id, title: 'Page' },
        { kind: 'conversation', id, title: 'Combat ideas' },
      ],
    });

    chats.rename(id, 'Combat');
    expect(titles(store.list().favourites)).toEqual(['Combat']);

    chats.delete(id);
    expect(store.list().favourites).toEqual([]);
    expect(titles(store.list().recent)).toEqual(['Page']);
    expect(() => store.opened({ kind: 'conversation', id })).toThrow(RpcError);
  });

  it('lists opened mail and runs by subject and title, and drops deleted ones', () => {
    const page = pages.create(null, 'Page');
    const message = addMessage('Invoice for March', 7);
    const run = addRun('Fix the login form');
    store.opened({ kind: 'page', id: page.id });
    store.opened({ kind: 'mail', id: message });
    const result = store.opened({ kind: 'run', id: run });
    expect(result.recent).toEqual([
      { kind: 'run', id: run, title: 'Fix the login form' },
      { kind: 'mail', id: message, title: 'Invoice for March' },
      { kind: 'page', id: page.id, title: 'Page' },
    ]);

    database.db.$client
      .prepare('DELETE FROM mail_messages WHERE id = ?')
      .run(Number(message));
    database.db.$client.prepare('DELETE FROM agent_runs WHERE id = ?').run(run);
    expect(store.list().recent).toEqual([
      { kind: 'page', id: page.id, title: 'Page' },
    ]);
    // The next open clears their rows.
    store.opened({ kind: 'page', id: pages.create(null, 'Other').id });
    const kinds = database.db.$client
      .prepare('SELECT kind FROM recent_items ORDER BY kind')
      .all();
    expect(kinds).toEqual([{ kind: 'page' }, { kind: 'page' }]);
    expect(() => store.opened({ kind: 'mail', id: message })).toThrow(
      'No such mail',
    );
    expect(() => store.opened({ kind: 'run', id: run })).toThrow('No such run');
  });

  it('takes a message by its number and a run by its UUID', () => {
    const run = crypto.randomUUID();
    expect(RecentTarget.safeParse({ kind: 'mail', id: '12' }).success).toBe(
      true,
    );
    for (const id of ['0', '012', '1.5', 'x', '12 ', '1'.repeat(17), run]) {
      expect(RecentTarget.safeParse({ kind: 'mail', id }).success).toBe(false);
    }
    expect(RecentTarget.safeParse({ kind: 'run', id: run }).success).toBe(true);
    expect(RecentTarget.safeParse({ kind: 'run', id: '12' }).success).toBe(
      false,
    );
  });

  it('lists the latest opened items first and keeps only the last ten', () => {
    const made = Array.from({ length: MAX_RECENT + 2 }, (_, i) =>
      pages.create(null, `P${i}`),
    );
    for (const page of made) store.opened({ kind: 'page', id: page.id });
    const task = tasks.create('Task');
    store.opened({ kind: 'task', id: task.id });
    // Opening an older one again moves it to the top.
    const result = store.opened({ kind: 'page', id: made[5]!.id });

    expect(titles(result.recent)).toEqual([
      'P5',
      'Task',
      'P11',
      'P10',
      'P9',
      'P8',
      'P7',
      'P6',
      'P4',
      'P3',
    ]);
    const stored = database.db.$client
      .prepare('SELECT COUNT(*) AS n FROM recent_items')
      .get() as { n: number };
    expect(stored.n).toBe(MAX_RECENT);
  });

  it('refuses ids that are not a page or task', () => {
    const page = pages.create(null, 'A');
    expect(() => store.star({ kind: 'task', id: page.id }, true)).toThrow(
      RpcError,
    );
    expect(() => store.opened({ kind: 'task', id: page.id })).toThrow(
      'No such task',
    );
  });

  it('tells listeners only about real changes', () => {
    const page = pages.create(null, 'A');
    const changes: ShortcutChange[] = [];
    store.onChange((change) => changes.push(change));
    const origin = {};

    store.opened({ kind: 'page', id: page.id }, origin);
    store.opened({ kind: 'page', id: page.id }, origin);
    store.star({ kind: 'page', id: page.id }, true, origin);
    store.star({ kind: 'page', id: page.id }, true, origin);
    store.star({ kind: 'page', id: page.id }, false);
    store.star({ kind: 'page', id: page.id }, false);

    expect(changes).toEqual([{ origin }, { origin }, { origin: undefined }]);
  });

  it('survives reopening the database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariadne-shortcuts-'));
    const path = join(dir, 'workspace.db');
    const first = openDatabase(path);
    try {
      const page = new PageStore(first.db).create(null, 'Kept');
      new ShortcutStore(first.db).star({ kind: 'page', id: page.id }, true);
      new ShortcutStore(first.db).opened({ kind: 'page', id: page.id });
    } finally {
      first.close();
    }
    const second = openDatabase(path);
    try {
      const list = new ShortcutStore(second.db).list();
      expect(titles(list.favourites)).toEqual(['Kept']);
      expect(titles(list.recent)).toEqual(['Kept']);
    } finally {
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
