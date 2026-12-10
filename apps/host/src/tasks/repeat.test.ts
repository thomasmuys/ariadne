import type { TaskRepeat } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { pageText } from '../search.ts';
import { TaskStore, type TaskChange } from './store.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let projects: ProjectStore;

// Thursday 10 December 2026, in the afternoon.
const TODAY = new Date(2026, 11, 10, 15);
const WEEKLY: TaskRepeat = { rule: 'weekly', days: ['thu'], from: 'due' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TODAY);
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, new PageStore(database.db), tasks);
});
afterEach(() => {
  database.close();
  vi.useRealTimers();
});

const describeTask = (id: string, text: string) =>
  tasks.writeDescription(id, (doc) =>
    doc.getXmlFragment('content').insert(0, [new Y.XmlText(text)]),
  );

describe('repeating tasks', () => {
  it('leaves next week’s copy in To do when a weekly task is done', () => {
    const game = projects.create('Game').id;
    const playtest = tasks.add('Weekly playtest', {
      projectId: game,
      priority: 'high',
      dueDate: '2026-12-10',
      labels: ['Ritual'],
    });
    const points = tasks.fields.create({
      projectId: game,
      name: 'Points',
      type: 'number',
    });
    tasks.setFields(playtest.id, {
      repeat: WEEKLY,
      fieldValues: { [points.id]: 2 },
    });
    describeTask(playtest.id, 'Play the latest build for an hour.');
    const changes: TaskChange[] = [];
    tasks.onChange((change) => changes.push(change));

    const moved = tasks.move(playtest.id, { status: 'done' }, 'app');

    const copy = moved.find((t) => t.id !== playtest.id);
    expect(copy).toMatchObject({
      title: 'Weekly playtest',
      status: 'todo',
      dueDate: '2026-12-17',
      priority: 'high',
      projectId: game,
      labels: playtest.labels,
      fieldValues: { [points.id]: 2 },
      repeat: WEEKLY,
      doneAt: null,
    });
    expect(copy?.key).not.toBe(playtest.key);
    expect(tasks.readDescription(copy?.id ?? '', pageText)).toContain(
      'Play the latest build for an hour.',
    );
    // The old one is done and hands its repeat on.
    expect(tasks.get(playtest.id)).toMatchObject({
      status: 'done',
      repeat: null,
    });
    expect(moved.find((t) => t.id === playtest.id)?.repeat).toBeNull();
    expect(changes).toEqual([{ kind: 'list', origin: 'app' }]);
  });

  it('makes one copy however often the old task is reopened and finished', () => {
    const chore = tasks.add('Water plants', { dueDate: '2026-12-10' });
    tasks.setFields(chore.id, { repeat: { rule: 'daily', from: 'due' } });
    tasks.move(chore.id, { status: 'done' });
    tasks.move(chore.id, { status: 'todo' });
    tasks.move(chore.id, { status: 'done' });
    expect(tasks.list().map((t) => [t.title, t.status, t.dueDate])).toEqual([
      ['Water plants', 'todo', '2026-12-11'],
      ['Water plants', 'done', '2026-12-10'],
    ]);
  });

  it('counts from the day it is done when asked', () => {
    const backup = tasks.add('Back up the laptop', { dueDate: '2026-11-01' });
    tasks.setFields(backup.id, {
      repeat: { rule: 'everyDays', days: 10, from: 'done' },
    });
    const [, copy] = tasks.move(backup.id, { status: 'done' });
    expect(copy?.dueDate).toBe('2026-12-20');
  });

  it('copies subtasks finished along with their parent, inside it', () => {
    const release = tasks.create('Release');
    const notes = tasks.create('Write notes', 'todo', undefined, {
      parentId: release.id,
    });
    tasks.setFields(notes.id, { repeat: WEEKLY });
    const moved = tasks.move(release.id, { status: 'done', subtasks: 'done' });
    const copy = moved.find(
      (t) => t.title === 'Write notes' && t.id !== notes.id,
    );
    expect(copy).toMatchObject({ status: 'todo', parentId: release.id });
  });

  it('keeps the copy in its sprint while that is open', () => {
    const sprint = tasks.sprints.create({
      name: 'Sprint 1',
      startDate: '2026-12-07',
      endDate: '2026-12-20',
    });
    const standup = tasks.create('Standup notes');
    tasks.setFields(standup.id, { sprintId: sprint.id, repeat: WEEKLY });
    const [, copy] = tasks.move(standup.id, { status: 'done' });
    expect(copy?.sprintId).toBe(sprint.id);
  });

  it('makes no copy for a task without a repeat, and stops one with null', () => {
    const once = tasks.create('Once');
    expect(tasks.move(once.id, { status: 'done' })).toHaveLength(1);
    const stopped = tasks.create('Stopped');
    tasks.setFields(stopped.id, { repeat: WEEKLY });
    expect(tasks.setFields(stopped.id, { repeat: null }).repeat).toBeNull();
    tasks.move(stopped.id, { status: 'done' });
    expect(tasks.list()).toHaveLength(2);
  });

  it('tells no one when the repeat set is the same', () => {
    const chore = tasks.create('Chore');
    tasks.setFields(chore.id, { repeat: WEEKLY });
    const changes: TaskChange[] = [];
    tasks.onChange((change) => changes.push(change));
    tasks.setFields(chore.id, { repeat: { ...WEEKLY } });
    expect(changes).toEqual([]);
  });
});
