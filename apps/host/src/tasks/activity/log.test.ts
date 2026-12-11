import {
  activityEntryText,
  type TaskActivityEntry,
  type TaskRepeat,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../../db/index.ts';
import { taskActivity } from '../../db/task-activity-schema.ts';
import { ActorOrigin, AI_ORIGIN } from '../../origins.ts';
import { PageStore } from '../../pages.ts';
import { ProjectStore } from '../../projects.ts';
import { BulkTaskChanges } from '../bulk.ts';
import { TaskStore } from '../store.ts';
import { typicalMs } from '../../../../../test-fixtures/timing.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let projects: ProjectStore;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 10, 15));
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, new PageStore(database.db), tasks);
});
afterEach(() => {
  database.close();
  vi.useRealTimers();
});

/** A task's activity, newest first, as the lines agents read. */
const said = (id: string) =>
  tasks.activity.list(id).entries.map((entry) => activityEntryText(entry));

const entries = (id: string): TaskActivityEntry[] =>
  tasks.activity.list(id).entries;

const RUN = new ActorOrigin({
  kind: 'agent',
  name: 'Claude Code',
  runId: '11111111-1111-4111-8111-111111111111',
});

describe('task activity', () => {
  it('notes who created a task, with what it was made with, as one entry', () => {
    const game = projects.create('Cave Game').id;
    const task = tasks.add(
      'Fix the jump',
      { projectId: game, priority: 'high', labels: ['Bug'] },
      RUN,
    );
    expect(said(task.id)).toEqual([
      'Claude Code created the task, moved it to Cave Game, set the priority to High and added the label Bug.',
    ]);
    expect(entries(task.id)[0]).toMatchObject({
      kind: 'created',
      actor: { kind: 'agent', runId: '11111111-1111-4111-8111-111111111111' },
      at: new Date().toISOString(),
    });
  });

  it('notes a rename and a project deleted from under its tasks', () => {
    const game = projects.create('Cave Game').id;
    const task = tasks.add('Fix', { projectId: game });
    tasks.rename(task.id, 'Fix it');
    tasks.rename(task.id, 'Fix it');
    projects.delete(game);
    expect(said(task.id).slice(0, 2)).toEqual([
      'You took it out of Cave Game.',
      'You renamed it from “Fix” to “Fix it”.',
    ]);
  });

  it('writes one entry for a change of several fields, newest first', () => {
    const task = tasks.create('Fix the jump');
    vi.advanceTimersByTime(60_000);
    tasks.setFields(task.id, { priority: 'urgent', dueDate: '2026-12-12' });
    tasks.rename(task.id, 'Fix the double jump', AI_ORIGIN);
    tasks.move(task.id, { status: 'doing' }, AI_ORIGIN);
    expect(said(task.id)).toEqual([
      'The assistant moved it from To do to Doing.',
      'The assistant renamed it from “Fix the jump” to “Fix the double jump”.',
      'You set the priority to Urgent and set the due date to 2026-12-12.',
      'You created the task.',
    ]);
  });

  it('notes nothing for a change that changes nothing, or only the order', () => {
    const task = tasks.create('Fix the jump');
    tasks.create('Another');
    tasks.setFields(task.id, { priority: 'none' });
    tasks.move(task.id, { status: 'todo', index: 1 });
    expect(said(task.id)).toEqual(['You created the task.']);
  });

  it('notes a blocking link on both tasks', () => {
    const engine = tasks.create('Engine');
    const jump = tasks.create('Jump');
    tasks.setFields(jump.id, { blockedBy: [engine.id] });
    expect(said(jump.id)[0]).toBe('You marked it blocked by T-1 “Engine”.');
    expect(said(engine.id)[0]).toBe('You marked it blocking T-2 “Jump”.');
    tasks.setBlock({ blockerId: engine.id, blockedId: jump.id }, false);
    expect(said(jump.id)[0]).toBe('You unblocked it from T-1 “Engine”.');
    expect(said(engine.id)[0]).toBe('You stopped it blocking T-2 “Jump”.');
  });

  it('names labels, projects and sprints as they were then', () => {
    const game = projects.create('Cave Game').id;
    const task = tasks.add('Fix', { projectId: game });
    const sprint = tasks.sprints.create({
      name: 'Sprint 1',
      startDate: '2026-12-07',
      endDate: '2026-12-18',
    });
    tasks.setFields(task.id, {
      labels: tasks.labelIds(['Bug']),
      sprintId: sprint.id,
    });
    const [bug] = tasks.labels();
    tasks.updateLabel(bug!.id, { name: 'Defect' });
    projects.delete(game);
    expect(said(task.id).slice(0, 2)).toEqual([
      'You took it out of Cave Game.',
      'You put it in Sprint 1 and added the label Bug.',
    ]);
  });

  it('carries the tasks inside along when their parent moves project', () => {
    const game = projects.create('Game').id;
    const epic = tasks.create('Launch', 'todo', undefined, { kind: 'epic' });
    const task = tasks.create('Trailer', 'todo', undefined, {
      parentId: epic.id,
    });
    tasks.setFields(epic.id, { projectId: game });
    expect(said(task.id)).toEqual([
      'You moved it to Game.',
      'You created the task and put it inside T-1 “Launch”.',
    ]);
  });

  it('writes one entry per task for a bulk change and one for its undo', () => {
    const bulk = new BulkTaskChanges({ db: database.db, tasks });
    const a = tasks.create('Art');
    const b = tasks.create('Build', 'doing');
    const { undo } = bulk.change([a.id, b.id], {
      field: 'status',
      status: 'done',
    });
    bulk.undo(undo!);
    expect(said(b.id)).toEqual([
      'You moved it from Done to Doing.',
      'You moved it from Doing to Done.',
      'You created the task and moved it from To do to Doing.',
    ]);
    expect(said(a.id)).toHaveLength(3);
  });

  it('joins the steps of one action, and drops fields that came back', () => {
    const task = tasks.create('Fix');
    tasks.hold(() => {
      tasks.setFields(task.id, { priority: 'high' });
      tasks.setFields(task.id, { priority: 'none', dueDate: '2026-12-24' });
      tasks.move(task.id, { status: 'doing' });
    });
    expect(said(task.id)[0]).toBe(
      'You moved it from To do to Doing and set the due date to 2026-12-24.',
    );
    tasks.hold(() => {
      tasks.setFields(task.id, { dueDate: null });
      tasks.setFields(task.id, { dueDate: '2026-12-24' });
    });
    expect(said(task.id)).toHaveLength(2);
  });

  it('says which copy a repeating task left, and the copy which task it repeats', () => {
    const weekly: TaskRepeat = { rule: 'weekly', days: ['thu'], from: 'due' };
    const task = tasks.add('Playtest', {
      dueDate: '2026-12-10',
      repeat: weekly,
    });
    const [, copy] = tasks.move(task.id, { status: 'done' });
    expect(said(task.id)[0]).toBe(
      'You moved it from To do to Done and finished this repeat; the next one is T-2 “Playtest”.',
    );
    expect(said(copy!.id)).toEqual([
      'You made it as the next repeat of T-1 “Playtest”, set the due date to 2026-12-17 and set it to repeat weekly on Thu.',
    ]);
  });

  it('keeps the activity through the trash, and forgets it once deleted for good', () => {
    const epic = tasks.create('Launch', 'todo', undefined, { kind: 'epic' });
    const task = tasks.create('Trailer', 'todo', undefined, {
      parentId: epic.id,
    });
    tasks.trash.put([epic.id]);
    tasks.trash.untrash([epic.id]);
    expect(said(task.id)).toEqual([
      'You restored it from the trash.',
      'You moved it to the trash.',
      'You created the task and put it inside T-1 “Launch”.',
    ]);
    tasks.trash.put([epic.id]);
    tasks.trash.deleteForever(epic.id);
    expect(said(task.id)).toEqual([]);
  });

  it('notes what deleting a label, a field, a choice or a sprint took from tasks', () => {
    const game = projects.create('Game').id;
    const task = tasks.add('Fix', { projectId: game, labels: ['Bug'] });
    const engine = tasks.fields.create({
      projectId: game,
      name: 'Engine',
      type: 'choice',
      choices: ['Unity', 'Godot'],
    });
    const notes = tasks.fields.create({
      projectId: game,
      name: 'Notes',
      type: 'text',
    });
    const sprint = tasks.sprints.create({
      name: 'Sprint 1',
      startDate: '2026-12-07',
      endDate: '2026-12-18',
    });
    const unity = engine.choices[0]!.id;
    tasks.setFields(task.id, {
      sprintId: sprint.id,
      fieldValues: { [engine.id]: unity, [notes.id]: 'Slow' },
    });
    tasks.deleteLabel(tasks.labels()[0]!.id);
    tasks.fields.update(engine.id, { choices: [{ name: 'Godot' }] });
    tasks.fields.delete(notes.id);
    tasks.sprints.delete(sprint.id);
    expect(said(task.id).slice(0, 4)).toEqual([
      'You moved it to the backlog from Sprint 1.',
      'You cleared Notes.',
      'You cleared Engine.',
      'You removed the label Bug.',
    ]);
  });

  it('notes the tasks a closed sprint carries over', () => {
    const next = tasks.sprints.create({
      name: 'Sprint 2',
      startDate: '2026-12-21',
      endDate: '2027-01-01',
    });
    const sprint = tasks.sprints.create({
      name: 'Sprint 1',
      startDate: '2026-12-07',
      endDate: '2026-12-18',
    });
    const open = tasks.create('Open');
    const done = tasks.create('Done', 'done');
    for (const t of [open, done])
      tasks.setFields(t.id, { sprintId: sprint.id });
    tasks.sprints.close(sprint.id, next.id);
    expect(said(open.id)[0]).toBe('You put it in Sprint 2.');
    expect(said(done.id)[0]).toBe('You put it in Sprint 1.');
  });

  it('notes on the other task when a linked task goes to the trash and back', () => {
    const engine = tasks.create('Engine');
    const jump = tasks.create('Jump');
    tasks.setFields(jump.id, { blockedBy: [engine.id] });
    tasks.trash.put([engine.id]);
    expect(said(jump.id)[0]).toBe('You unblocked it from T-1 “Engine”.');
    tasks.trash.untrash([engine.id]);
    expect(said(jump.id)[0]).toBe('You marked it blocked by T-1 “Engine”.');
  });

  it('loads the latest entries first and older ones on request', () => {
    const task = tasks.create('Busy');
    for (let i = 1; i <= 120; i += 1) tasks.rename(task.id, `Busy ${i}`);
    const first = tasks.activity.list(task.id);
    expect(first.entries).toHaveLength(50);
    expect(first.more).toBe(true);
    expect(activityEntryText(first.entries[0]!)).toBe(
      'You renamed it from “Busy 119” to “Busy 120”.',
    );
    const rest = tasks.activity.list(task.id, {
      before: first.entries.at(-1)!.id,
      limit: 200,
    });
    expect(rest.entries).toHaveLength(71);
    expect(rest.more).toBe(false);
    expect(activityEntryText(rest.entries.at(-1)!)).toBe(
      'You created the task.',
    );
  });

  it('opens a task with 1,000 entries quickly', () => {
    const task = tasks.create('Busy');
    const other = tasks.create('Other');
    // Written straight to the table: what is timed is the read, and 2,000
    // renames through the store take seconds on a busy CI machine.
    const rows = [task.id, other.id].flatMap((taskId) =>
      Array.from({ length: 1000 }, (_, i) => ({
        taskId,
        at: new Date().toISOString(),
        actor: { kind: 'user' },
        kind: 'changed' as const,
        changes: [{ field: 'title', from: `${i}`, to: `${i + 1}` }],
      })),
    );
    for (let start = 0; start < rows.length; start += 200)
      database.db
        .insert(taskActivity)
        .values(rows.slice(start, start + 200))
        .run();
    expect(tasks.activity.list(task.id).entries).toHaveLength(50);
    // Loose: CI machines vary. The index keeps it far below this.
    expect(typicalMs(() => tasks.activity.list(task.id))).toBeLessThan(250);
  });
});
