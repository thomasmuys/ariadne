import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { ShortcutStore } from '../shortcuts.ts';
import { TaskStore, type TaskChange } from './store.ts';
import { TimeEntryStore } from './time.ts';
import { POSITION_STEP as STEP } from '@ariadne/contracts';

let database: OpenedDatabase;
let tasks: TaskStore;
let projects: ProjectStore;
let changes: TaskChange[];

beforeEach(() => {
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, new PageStore(database.db), tasks);
  changes = [];
  tasks.onChange((change) => changes.push(change));
});
afterEach(() => database.close());

const titles = () => tasks.list().map((task) => task.title);
const describeTask = (id: string, text: string) =>
  tasks.writeDescription(id, (doc) => {
    doc.getXmlFragment('default').insert(0, [new Y.XmlText(text)]);
  });
const description = (id: string) =>
  tasks.readDescription(id, (doc) => doc.getXmlFragment('default').toString());

describe('TaskTrash', () => {
  it('moves a task and its subtasks out of the list and lists it in the trash', () => {
    const epic = tasks.add('Launch', { kind: 'epic' }).id;
    const task = tasks.add('Write post', { parentId: epic }).id;
    tasks.add('Proofread', { parentId: task });
    tasks.add('Keep');
    changes = [];

    const { deleted, trashed } = tasks.trash.put([epic], 'app');

    expect(deleted).toHaveLength(3);
    expect(deleted[0]).toBe(epic);
    expect(trashed).toEqual([epic]);
    expect(titles()).toEqual(['Keep']);
    // Deleting moves no other task.
    expect(tasks.get(tasks.list()[0]!.id).position).toBe(3 * STEP);
    expect(() => tasks.get(task)).toThrow('Task not found');
    expect(tasks.search('Proofread', { limit: 5 })).toEqual([]);
    expect(changes).toEqual([{ kind: 'list', origin: 'app' }]);
    expect(tasks.trash.list()).toEqual([
      {
        id: epic,
        key: 'T-1',
        title: 'Launch',
        projectId: null,
        trashedAt: expect.any(String),
        subtasks: 2,
      },
    ]);
  });

  it('restores a task with its subtasks, description, labels and blockers in place', () => {
    const first = tasks.add('First').id;
    const parent = tasks.add('Parent', { labels: ['Urgent'] }).id;
    const child = tasks.add('Child', { parentId: parent }).id;
    tasks.add('Last');
    const blocker = tasks.add('Blocker', { status: 'doing' }).id;
    const waiting = tasks.add('Waiting', { status: 'doing' }).id;
    tasks.setFields(parent, { blockedBy: [blocker], blocks: [waiting] });
    tasks.setFields(child, { dueDate: '2026-12-24', priority: 'high' });
    describeTask(child, 'Check the numbers');
    const before = tasks.list();

    tasks.trash.put([parent]);
    expect(tasks.get(waiting).blockedBy).toEqual([]);
    const restored = tasks.trash.untrash([parent], 'app');

    expect(restored.map((t) => t.title)).toEqual(['Parent', 'Child']);
    // In the same order; positions may differ.
    expect(tasks.list()).toEqual(
      before.map((task) => ({
        ...task,
        position: expect.any(Number),
        updatedAt: expect.any(String),
      })),
    );
    expect(tasks.get(parent).labels).toEqual(before[1]!.labels);
    expect(tasks.get(parent).blockedBy).toEqual([blocker]);
    expect(tasks.get(waiting).blockedBy).toEqual([parent]);
    expect(description(child)).toContain('Check the numbers');
    expect(tasks.get(first).position).toBe(0);
    expect(tasks.trash.list()).toEqual([]);
  });

  it('brings several tasks deleted together back in their old order', () => {
    const [a, , c, , e] = ['A', 'B', 'C', 'D', 'E'].map(
      (title) => tasks.add(title).id,
    );
    const { trashed } = tasks.trash.put([a!, c!, e!]);
    expect(titles()).toEqual(['B', 'D']);
    tasks.add('F');
    tasks.trash.untrash(trashed);
    expect(titles()).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it('puts a task back at its old place, whatever positions changed since', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((title) => tasks.add(title).id);
    const { trashed } = tasks.trash.put([a!]);
    // C moves to the top and takes the position A had.
    tasks.move(c!, { status: 'todo', index: 0 });
    expect(tasks.get(c!).position).toBe(0);
    tasks.trash.untrash(trashed);
    expect(titles()).toEqual(['A', 'C', 'B']);
    expect(tasks.get(a!).position).toBe(-STEP);
    expect(tasks.get(b!).position).toBe(STEP);
  });

  it('keeps time entries, stopping a running timer, and custom field values', () => {
    const game = projects.create('Game').id;
    const engine = tasks.fields.create({
      projectId: game,
      name: 'Engine',
      type: 'text',
      choices: [],
    });
    const task = tasks.add('Level', { projectId: game }).id;
    tasks.setFields(task, { fieldValues: { [engine.id]: 'Godot' } });
    let clock = new Date('2026-12-10T09:00:00Z');
    const time = new TimeEntryStore(database.db, { now: () => clock });
    time.start(task);
    clock = new Date('2026-12-10T09:30:00Z');

    tasks.trash.put([task]);
    expect(time.running()).toBeNull();
    tasks.trash.untrash([task]);

    expect(tasks.get(task).projectId).toBe(game);
    expect(tasks.get(task).fieldValues).toEqual({ [engine.id]: 'Godot' });
    const [entry] = time.list(task);
    expect(entry?.startedAt).toBe('2026-12-10T09:00:00.000Z');
    expect(entry?.endedAt).not.toBeNull();
    expect(time.running()).toBeNull();
  });

  it('leaves out a choice taken off its field meanwhile', () => {
    const game = projects.create('Game').id;
    const engine = tasks.fields.create({
      projectId: game,
      name: 'Engine',
      type: 'choice',
      choices: ['Unity', 'Godot'],
    });
    const [unity, godot] = engine.choices;
    const task = tasks.add('Level', { projectId: game }).id;
    tasks.setFields(task, { fieldValues: { [engine.id]: godot!.id } });
    tasks.trash.put([task]);
    tasks.fields.update(engine.id, { choices: [unity!] });
    tasks.trash.untrash([task]);
    expect(tasks.get(task).fieldValues).toEqual({});
  });

  it('leaves out what is gone by the time it comes back', () => {
    const game = projects.create('Game').id;
    const epic = tasks.add('Epic', { kind: 'epic', projectId: game }).id;
    const task = tasks.add('Task', { parentId: epic, labels: ['Old'] }).id;
    const blocker = tasks.add('Blocker').id;
    tasks.setFields(task, { blockedBy: [blocker] });

    tasks.trash.put([task]);
    tasks.delete(epic);
    tasks.delete(blocker);
    tasks.deleteLabel(tasks.findLabel('Old')!.id);
    tasks.trash.untrash([task]);

    const back = tasks.get(task);
    expect(back.parentId).toBeNull();
    // A subtask's project was its parent's: it keeps it.
    expect(back.projectId).toBe(game);
    expect(back.labels).toEqual([]);
    expect(back.blockedBy).toEqual([]);
  });

  it('skips a blocking link that would now close a loop', () => {
    const a = tasks.add('A').id;
    const b = tasks.add('B').id;
    const c = tasks.add('C').id;
    tasks.setFields(b, { blockedBy: [a] });
    tasks.setFields(a, { blockedBy: [c] });
    tasks.trash.put([a]);
    tasks.setFields(c, { blockedBy: [b] });

    tasks.trash.untrash([a]);

    // C blocks A again; A blocking B would now close A, B, C: skipped.
    expect(tasks.get(a).blockedBy).toEqual([c]);
    expect(tasks.get(b).blockedBy).toEqual([]);
    expect(tasks.get(c).blockedBy).toEqual([b]);
  });

  it('refuses to restore a task that is no longer in the trash', () => {
    const task = tasks.add('Once').id;
    tasks.trash.put([task]);
    tasks.trash.untrash([task]);
    expect(() => tasks.trash.untrash([task])).toThrow(
      'That task is no longer in the trash.',
    );
    expect(titles()).toEqual(['Once']);
  });

  it('deletes for good one task, the ones seen, or those older than 30 days', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((title) => tasks.add(title).id);
    const sub = tasks.add('Sub', { parentId: a! }).id;
    tasks.trash.put([a!]);
    tasks.trash.put([b!]);
    changes = [];

    expect(tasks.trash.deleteForever(a!, 'app').sort()).toEqual(
      [a!, sub].sort(),
    );
    expect(changes).toEqual([{ kind: 'list', origin: 'app' }]);
    expect(() => tasks.trash.deleteForever(a!)).toThrow(
      'no longer in the trash',
    );
    tasks.trash.put([c!]);
    // Only what the user saw: C went to the trash after.
    expect(tasks.trash.empty([b!])).toEqual([b]);
    expect(tasks.trash.list().map((t) => t.title)).toEqual(['C']);

    const now = Date.now();
    expect(tasks.trash.purgeExpired(new Date(now + 29 * 86_400_000))).toEqual(
      [],
    );
    expect(tasks.trash.purgeExpired(new Date(now + 31 * 86_400_000))).toEqual([
      c,
    ]);
    expect(tasks.trash.list()).toEqual([]);
  });

  it('keeps stars on a trashed task for when it comes back', () => {
    const shortcuts = new ShortcutStore(database.db);
    const task = tasks.add('Starred').id;
    const other = tasks.add('Other').id;
    shortcuts.star({ kind: 'task', id: task }, true);
    tasks.trash.put([task]);
    // Starring something else clears out stars on deleted things.
    shortcuts.star({ kind: 'task', id: other }, true);
    expect(shortcuts.list().favourites.map((s) => s.id)).toEqual([other]);
    tasks.trash.untrash([task]);
    expect(shortcuts.list().favourites.map((s) => s.id)).toEqual([task, other]);
  });
});
