import { MAX_CHANGED_ROWS } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { PageStore } from './pages.ts';
import { TaskStore } from './tasks/store.ts';

let database: OpenedDatabase;

beforeEach(() => {
  database = openDatabase(':memory:');
});
afterEach(() => database.close());

/** Ids of the rows, sorted, for comparing. */
const ids = (rows: readonly { id: string }[] | undefined) =>
  rows?.map((row) => row.id).sort();

describe('task list changes', () => {
  let tasks: TaskStore;
  beforeEach(() => {
    tasks = new TaskStore(database.db);
  });

  it('names the tasks a change touched, each change one version on', () => {
    const a = tasks.add('A');
    const first = tasks.changes.next();
    expect(first.rows?.changed.map((task) => task.title)).toEqual(['A']);
    expect(first.rows?.removed).toEqual([]);
    expect(first.trash).toBe(false);

    const b = tasks.add('B');
    tasks.changes.next();
    tasks.move(b.id, { status: 'doing', index: 0 });
    const moved = tasks.changes.next();
    expect(moved.version).toBe(first.version + 2);
    expect(moved.rows?.changed).toEqual([tasks.get(b.id)]);
    expect(ids(moved.rows?.changed)).not.toContain(a.id);
  });

  it('counts labels, field values and blockers as part of a task', () => {
    const a = tasks.add('A');
    const b = tasks.add('B');
    tasks.changes.next();
    tasks.setFields(a.id, { priority: 'high' });
    expect(tasks.changes.next().rows?.changed).toEqual([tasks.get(a.id)]);
    tasks.setBlock({ blockedId: b.id, blockerId: a.id }, true);
    expect(ids(tasks.changes.next().rows?.changed)).toEqual([b.id]);
    // Deleting the blocker takes its link along: the task it blocked changed.
    tasks.delete(a.id);
    expect(tasks.changes.next().rows).toEqual({
      changed: [tasks.get(b.id)],
      removed: [a.id],
    });
  });

  it('names a task that went to the trash as removed, and says the trash changed', () => {
    const a = tasks.add('A');
    tasks.changes.next();
    tasks.trash.put([a.id]);
    const trashed = tasks.changes.next();
    expect(trashed.rows).toEqual({ changed: [], removed: [a.id] });
    expect(trashed.trash).toBe(true);

    tasks.trash.untrash([a.id]);
    const restored = tasks.changes.next();
    expect(ids(restored.rows?.changed)).toEqual([a.id]);
    expect(restored.trash).toBe(true);
  });

  it('sends no rows when labels, sprints or custom fields changed', () => {
    tasks.add('A');
    tasks.changes.next();
    tasks.createLabel('Bug');
    expect(tasks.changes.next().rows).toBeUndefined();
    tasks.sprints.create({
      name: 'One',
      startDate: '2026-01-01',
      endDate: '2026-01-14',
    });
    expect(tasks.changes.next().rows).toBeUndefined();
    tasks.add('B');
    expect(tasks.changes.next().rows?.changed).toHaveLength(1);
  });

  it('sends no rows when a change touched more than fit in one event', () => {
    for (let at = 0; at <= MAX_CHANGED_ROWS; at++) tasks.add(`Task ${at}`);
    expect(tasks.changes.next().rows).toBeUndefined();
    tasks.add('One more');
    expect(tasks.changes.next().rows?.changed).toHaveLength(1);
  });

  it('forgets what a rolled back transaction wrote', () => {
    const a = tasks.add('A');
    tasks.changes.next();
    expect(() =>
      database.db.transaction(() => {
        tasks.rename(a.id, 'Renamed');
        throw new Error('rolled back');
      }),
    ).toThrow('rolled back');
    expect(tasks.changes.next().rows).toEqual({ changed: [], removed: [] });
  });
});

describe('page list changes', () => {
  let pages: PageStore;
  beforeEach(() => {
    pages = new PageStore(database.db);
  });

  it('names the pages a change touched', () => {
    const a = pages.create(null, 'A');
    pages.create(null, 'B');
    pages.changes.next();
    pages.rename(a.id, 'Renamed');
    const renamed = pages.changes.next();
    expect(renamed.rows?.changed.map((page) => page.title)).toEqual([
      'Renamed',
    ]);
    expect(renamed.trash).toBe(false);
  });

  it('names the pages that went to the trash as removed', () => {
    const parent = pages.create(null, 'Parent');
    const child = pages.create(parent.id, 'Child');
    pages.changes.next();
    pages.delete(parent.id);
    const trashed = pages.changes.next();
    expect(trashed.rows?.removed.sort()).toEqual([child.id, parent.id].sort());
    expect(trashed.trash).toBe(true);

    pages.trash.deleteForever(parent.id);
    const deleted = pages.changes.next();
    expect(deleted.rows?.changed).toEqual([]);
    expect(deleted.trash).toBe(true);
  });
});
