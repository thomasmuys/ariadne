import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { migrationsBefore } from '../test-migrations.ts';
import { Databases } from './databases.ts';
import type { DatabaseChange } from './properties.ts';

/* A project's tasks as a database (#1162): every property type, read and written as a row's. */

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let databases: Databases;
let game: string;
let changes: Omit<DatabaseChange, 'origin'>[];
let taskChanges: number;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  databases = new Databases(database.db, pages, tasks);
  game = new ProjectStore(database.db, pages, tasks).create('Game', '🎮').id;
  changes = [];
  taskChanges = 0;
  databases.onChange(({ databaseId, rows }) =>
    changes.push({ databaseId, rows }),
  );
  tasks.onChange(() => (taskChanges += 1));
});
afterEach(() => database.close());

const addTask = (title: string, projectId: string | null = game) =>
  tasks.create(title, 'todo', undefined, { projectId });

describe('tasks as a database', () => {
  it('tells the open task when the Fields dialog changes a property', () => {
    const field = tasks.fields.create({
      projectId: game,
      name: 'Engine',
      type: 'choice',
      choices: ['Unity', 'Godot'],
    });
    expect(changes).toEqual([{ databaseId: game, rows: null }]);
    changes = [];
    tasks.fields.update(field.id, { name: 'Runtime' });
    expect(changes).toEqual([{ databaseId: game, rows: null }]);
    changes = [];
    tasks.fields.delete(field.id);
    expect(changes).toEqual([{ databaseId: game, rows: null }]);
  });

  it('gives tasks properties of every type a person sets, read as a row', () => {
    const task = addTask('Port the renderer');
    const tags = databases.rows.addProperty(game, {
      name: 'Tags',
      type: 'multiSelect',
      choices: ['UI', 'Bug'],
    });
    const reviewed = databases.rows.addProperty(game, {
      name: 'Reviewed',
      type: 'checkbox',
    });
    const stage = databases.rows.addProperty(game, {
      name: 'Stage',
      type: 'status',
    });
    const created = databases.rows.addProperty(game, {
      name: 'Created',
      type: 'createdTime',
    });
    expect(changes).toContainEqual({ databaseId: game, rows: null });
    expect(taskChanges).toBeGreaterThan(0);

    const row = databases.rows.row(task.id);
    expect(row?.databaseId).toBe(game);
    expect(row?.properties.map((p) => [p.name, p.type])).toEqual([
      ['Tags', 'multiSelect'],
      ['Reviewed', 'checkbox'],
      ['Stage', 'status'],
      ['Created', 'createdTime'],
    ]);
    expect(row?.properties.every((p) => p.databaseId === game)).toBe(true);
    expect(row?.createdAt).toBe(task.createdAt);
    expect(created.databaseId).toBe(game);

    const [ui, bug] = tags.options.choices ?? [];
    const done = stage.options.choices?.find((c) => c.group === 'done');
    changes = [];
    taskChanges = 0;
    databases.rows.setValue(task.id, tags.id, [ui?.id ?? '', bug?.id ?? '']);
    databases.rows.setValue(task.id, reviewed.id, true);
    const after = databases.rows.setValue(task.id, stage.id, done?.id ?? '');
    expect(after.values).toEqual({
      [tags.id]: [ui?.id, bug?.id],
      [reviewed.id]: true,
      [stage.id]: done?.id,
    });
    expect(changes).toContainEqual({ databaseId: game, rows: [task.id] });
    expect(taskChanges).toBe(3);
    // The task itself carries them, as the task views and agents read it.
    expect(tasks.get(task.id).fieldValues).toEqual(after.values);
    // The task views list only the four types they show (#1163).
    expect(tasks.fields.list(game)).toEqual([]);
  });

  it('keeps types tasks lack yet, two-way links and other tasks out', () => {
    const pagesDb = pages.create(null, 'Notes').id;
    pages.setDatabase(pagesDb, true);
    for (const type of ['formula', 'rollup', 'id', 'createdBy'] as const) {
      expect(() =>
        databases.rows.addProperty(game, { name: type, type }),
      ).toThrow(/Tasks can't have/);
    }
    expect(() =>
      databases.rows.addProperty(game, {
        name: 'Notes',
        type: 'relation',
        relation: { to: 'database', databaseId: pagesDb, twoWay: true },
      }),
    ).toThrow(/one way for now/);
    const points = databases.rows.addProperty(game, {
      name: 'Points',
      type: 'number',
    });
    expect(() =>
      databases.properties.change(points.id, { type: 'id' }),
    ).toThrow(/Tasks can't have/);
    const loose = addTask('No project', null);
    expect(databases.rows.row(loose.id)).toBeNull();
    expect(() => databases.rows.setValue(loose.id, points.id, 3)).toThrow(
      "Points is a property of another project than this task's.",
    );
    expect(() =>
      databases.rows.setValue(addTask('Level').id, points.id, 'three'),
    ).toThrow('Points takes a number.');
  });

  it('links tasks to tasks and pages, leaving out what is gone', () => {
    const task = addTask('Port');
    const other = addTask('Ship');
    const page = pages.create(null, 'Spec').id;
    const blocks = databases.rows.addProperty(game, {
      name: 'Depends on',
      type: 'relation',
      relation: { to: 'tasks' },
    });
    const docs = databases.rows.addProperty(game, {
      name: 'Docs',
      type: 'relation',
      relation: { to: 'pages' },
    });
    databases.rows.setValue(task.id, blocks.id, [other.id]);
    databases.rows.setValue(task.id, docs.id, [page]);
    expect(() => databases.rows.setValue(task.id, docs.id, [other.id])).toThrow(
      /Docs links to a page/,
    );
    tasks.delete(other.id);
    expect(databases.rows.row(task.id)?.values).toEqual({ [docs.id]: [page] });
  });

  it('renames, retypes, duplicates, moves, deletes and restores task properties', () => {
    const task = addTask('Port');
    const kind = databases.rows.addProperty(game, {
      name: 'Kind',
      type: 'select',
      choices: ['Art', 'Code'],
    });
    const note = databases.rows.addProperty(game, {
      name: 'Note',
      type: 'text',
    });
    const code = kind.options.choices?.[1]?.id ?? '';
    databases.rows.setValue(task.id, kind.id, code);
    databases.rows.setValue(task.id, note.id, 'Fast path');

    databases.properties.change(kind.id, { name: 'Area' });
    expect(tasks.fields.list(game).map((f) => f.name)).toEqual([
      'Area',
      'Note',
    ]);
    const retyped = databases.properties.change(kind.id, {
      type: 'multiSelect',
    });
    expect(databases.rows.row(task.id)?.values[kind.id]).toEqual([code]);
    // A multi-select is no field the task views show yet.
    expect(tasks.fields.list(game).map((f) => f.name)).toEqual(['Note']);

    const copy = databases.properties.duplicate(note.id);
    expect(copy.databaseId).toBe(game);
    expect(databases.rows.row(task.id)?.values[copy.id]).toBe('Fast path');
    databases.properties.move(copy.id, 0);
    expect(databases.rows.row(task.id)?.properties.map((p) => p.name)).toEqual([
      'Note 2',
      'Area',
      'Note',
    ]);

    const deleted = databases.properties.delete(note.id);
    expect(databases.rows.row(task.id)?.values[note.id]).toBeUndefined();
    databases.properties.restore(deleted);
    expect(databases.rows.row(task.id)?.values[note.id]).toBe('Fast path');
    expect(retyped.before).not.toBeNull();
    databases.properties.restore(retyped.before ?? deleted);
    expect(databases.rows.row(task.id)?.values[kind.id]).toBe(code);
  });

  it('brings a trashed task back with its values, an old text day as a date', () => {
    const task = addTask('Port');
    const ship = tasks.fields.create({
      projectId: game,
      name: 'Ship',
      type: 'date',
    });
    const done = databases.rows.addProperty(game, {
      name: 'Done',
      type: 'checkbox',
    });
    databases.rows.setValue(task.id, ship.id, { start: '2027-01-04' });
    databases.rows.setValue(task.id, done.id, true);
    tasks.trash.put([task.id]);
    // Snapshots kept before #1162 hold days as text.
    const aged = database.db.$client
      .prepare(
        `UPDATE task_trash SET snapshot = replace(snapshot, '{"start":"2027-01-04"}', '"2027-01-04"') WHERE id = ?`,
      )
      .run(task.id);
    expect(aged.changes).toBe(1);
    tasks.trash.untrash([task.id]);
    expect(tasks.get(task.id).fieldValues).toEqual({
      [ship.id]: { start: '2027-01-04' },
      [done.id]: true,
    });
  });
});

describe('task dates migration', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('turns task days stored as text into dates, leaving rows alone', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-task-dates-'));
    const file = join(dir, 'workspace.db');
    const old = openDatabase(file, {
      migrationsFolder: migrationsBefore(dir, '0107_task_dates'),
    });
    const at = '2026-12-01T00:00:00.000Z';
    const project = '00000000-0000-4000-8000-000000000001';
    const task = '00000000-0000-4000-8000-000000000011';
    const ship = '00000000-0000-4000-8000-000000000021';
    const note = '00000000-0000-4000-8000-000000000022';
    const sqlite = old.db.$client;
    sqlite
      .prepare(
        `INSERT INTO projects (id, name, position, created_at, updated_at) VALUES (?, 'Game', 0, ?, ?)`,
      )
      .run(project, at, at);
    sqlite
      .prepare(
        `INSERT INTO tasks (id, title, status, position, project_id, number, created_at, updated_at)
         VALUES (?, 'Port', 'todo', 0, ?, 1, ?, ?)`,
      )
      .run(task, project, at, at);
    const property = sqlite.prepare(
      `INSERT INTO properties (id, project_id, name, type, options, position, created_at) VALUES (?, ?, ?, ?, '{}', ?, ?)`,
    );
    property.run(ship, project, 'Ship', 'date', 0, at);
    property.run(note, project, 'Note', 'text', 1, at);
    const value = sqlite.prepare(
      `INSERT INTO task_property_values (task_id, property_id, value) VALUES (?, ?, ?)`,
    );
    value.run(task, ship, '"2027-03-01"');
    value.run(task, note, '"2027-03-01"');
    old.close();

    const migrated = openDatabase(file);
    try {
      expect(new TaskStore(migrated.db).get(task).fieldValues).toEqual({
        [ship]: { start: '2027-03-01' },
        [note]: '2027-03-01',
      });
    } finally {
      migrated.close();
    }
  });
});
