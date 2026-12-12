import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore, type TaskChange } from './store.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let projects: ProjectStore;
let changes: TaskChange[];
let game: string;

beforeEach(() => {
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, new PageStore(database.db), tasks);
  game = projects.create('Game').id;
  changes = [];
  tasks.onChange((change) => changes.push(change));
});
afterEach(() => database.close());

const engineField = () =>
  tasks.fields.create(
    {
      projectId: game,
      name: 'Engine',
      type: 'choice',
      choices: ['Unity', 'Godot'],
    },
    'app',
  );

describe('custom fields', () => {
  it('adds an Engine field, sets it on three tasks and finds the Godot ones', () => {
    const engine = engineField();
    const [unity, godot] = engine.choices;
    expect(engine.choices.map((c) => c.name)).toEqual(['Unity', 'Godot']);
    expect(changes).toEqual([{ kind: 'list', origin: 'app' }]);
    const picks = [unity, godot, godot].map((choice, i) => {
      const task = tasks.create(`Task ${i}`, 'todo', undefined, {
        projectId: game,
      });
      return tasks.setFields(task.id, {
        fieldValues: { [engine.id]: choice?.id ?? null },
      });
    });
    expect(picks.map((t) => t.fieldValues[engine.id])).toEqual([
      unity?.id,
      godot?.id,
      godot?.id,
    ]);
    expect(
      tasks
        .list()
        .filter((t) => t.fieldValues[engine.id] === godot?.id)
        .map((t) => t.title),
    ).toEqual(['Task 1', 'Task 2']);
  });

  it('keeps text, numbers and days, and clears a value with null or empty text', () => {
    const notes = tasks.fields.create({
      projectId: game,
      name: 'Notes',
      type: 'text',
    });
    const points = tasks.fields.create({
      projectId: game,
      name: 'Points',
      type: 'number',
    });
    const ship = tasks.fields.create({
      projectId: game,
      name: 'Ship day',
      type: 'date',
    });
    const task = tasks.create('Level 1', 'todo', undefined, {
      projectId: game,
    });
    const set = tasks.setFields(task.id, {
      fieldValues: {
        [notes.id]: 'Boss fight',
        [points.id]: 3,
        [ship.id]: { start: '2027-03-01' },
      },
    });
    expect(set.fieldValues).toEqual({
      [notes.id]: 'Boss fight',
      [points.id]: 3,
      [ship.id]: { start: '2027-03-01' },
    });
    const cleared = tasks.setFields(task.id, {
      fieldValues: { [notes.id]: '  ', [points.id]: null },
    });
    expect(cleared.fieldValues).toEqual({ [ship.id]: { start: '2027-03-01' } });
    changes = [];
    tasks.setFields(task.id, { fieldValues: { [notes.id]: null } });
    expect(changes).toEqual([]);
  });

  it('refuses values that do not fit the field, and fields of another project', () => {
    const engine = engineField();
    const points = tasks.fields.create({
      projectId: game,
      name: 'Points',
      type: 'number',
    });
    const task = tasks.create('Port', 'todo', undefined, { projectId: game });
    expect(() =>
      tasks.setFields(task.id, { fieldValues: { [engine.id]: 'Unreal' } }),
    ).toThrow('Engine has no such option.');
    expect(() =>
      tasks.setFields(task.id, { fieldValues: { [points.id]: 'three' } }),
    ).toThrow('Points takes a number.');
    const loose = tasks.create('No project');
    expect(() =>
      tasks.setFields(loose.id, { fieldValues: { [points.id]: 3 } }),
    ).toThrow("Points is a property of another project than this task's.");
    expect(tasks.get(task.id).fieldValues).toEqual({});
  });

  it('drops values when a task and its subtasks move to another project', () => {
    const engine = engineField();
    const godot = engine.choices[1]?.id ?? '';
    const parent = tasks.create('Port', 'todo', undefined, { projectId: game });
    const child = tasks.create('Shaders', 'todo', undefined, {
      parentId: parent.id,
    });
    tasks.setFields(parent.id, { fieldValues: { [engine.id]: godot } });
    tasks.setFields(child.id, { fieldValues: { [engine.id]: godot } });
    const other = projects.create('Website').id;

    tasks.setFields(parent.id, { projectId: other });

    expect(tasks.get(parent.id).fieldValues).toEqual({});
    expect(tasks.get(child.id).fieldValues).toEqual({});
  });

  it('renames choices without losing them, and takes removed ones off tasks', () => {
    const engine = engineField();
    const [unity, godot] = engine.choices;
    const a = tasks.create('A', 'todo', undefined, { projectId: game });
    const b = tasks.create('B', 'todo', undefined, { projectId: game });
    tasks.setFields(a.id, { fieldValues: { [engine.id]: unity?.id ?? '' } });
    tasks.setFields(b.id, { fieldValues: { [engine.id]: godot?.id ?? '' } });

    const updated = tasks.fields.update(engine.id, {
      name: 'Game engine',
      choices: [{ id: godot?.id, name: 'Godot 4' }, { name: 'Bevy' }],
    });

    expect(updated.name).toBe('Game engine');
    expect(updated.choices.map((c) => c.name)).toEqual(['Godot 4', 'Bevy']);
    expect(updated.choices[0]?.id).toBe(godot?.id);
    expect(tasks.get(a.id).fieldValues).toEqual({});
    expect(tasks.get(b.id).fieldValues).toEqual({ [engine.id]: godot?.id });
  });

  it('keeps names unique per project and choices for choice fields only', () => {
    engineField();
    expect(() =>
      tasks.fields.create({ projectId: game, name: 'ENGINE', type: 'text' }),
    ).toThrow('This project already has a field called Engine.');
    expect(() =>
      tasks.fields.create({
        projectId: game,
        name: 'Size',
        type: 'number',
        choices: ['Big'],
      }),
    ).toThrow('Only a choice field has choices.');
    expect(() =>
      tasks.fields.create({
        projectId: game,
        name: 'Platform',
        type: 'choice',
        choices: ['PC', 'pc'],
      }),
    ).toThrow('There are two choices called pc.');
    // Another project may use the same name.
    const site = projects.create('Website').id;
    expect(
      tasks.fields.create({ projectId: site, name: 'Engine', type: 'text' })
        .name,
    ).toBe('Engine');
    expect(tasks.fields.list(game).map((f) => f.name)).toEqual(['Engine']);
  });

  it('deletes a field with its values, and a project with its fields', () => {
    const engine = engineField();
    const notes = tasks.fields.create({
      projectId: game,
      name: 'Notes',
      type: 'text',
    });
    const task = tasks.create('A', 'todo', undefined, { projectId: game });
    tasks.setFields(task.id, {
      fieldValues: {
        [engine.id]: engine.choices[0]?.id ?? '',
        [notes.id]: 'Hi',
      },
    });

    tasks.fields.delete(engine.id);
    expect(tasks.get(task.id).fieldValues).toEqual({ [notes.id]: 'Hi' });

    projects.delete(game);
    expect(tasks.fields.list()).toEqual([]);
    expect(tasks.get(task.id).fieldValues).toEqual({});
  });

  it('deletes a task’s values with the task', () => {
    const notes = tasks.fields.create({
      projectId: game,
      name: 'Notes',
      type: 'text',
    });
    const task = tasks.create('A', 'todo', undefined, { projectId: game });
    tasks.setFields(task.id, { fieldValues: { [notes.id]: 'Hi' } });
    tasks.delete(task.id);
    const left = database.db.$client
      .prepare('SELECT count(*) AS n FROM task_property_values')
      .get() as { n: number };
    expect(left.n).toBe(0);
  });
});
