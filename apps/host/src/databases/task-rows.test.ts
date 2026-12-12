import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { migrationsBefore } from '../test-migrations.ts';
import { AGENT_ORIGIN } from '../origins.ts';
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

  it('keeps tasks of no project and wrong values out', () => {
    const points = databases.rows.addProperty(game, {
      name: 'Points',
      type: 'number',
    });
    const loose = addTask('No project', null);
    expect(databases.rows.row(loose.id)).toBeNull();
    expect(() => databases.rows.setValue(loose.id, points.id, 3)).toThrow(
      "Points is a property of another project than this task's.",
    );
    expect(() =>
      databases.rows.setValue(addTask('Level').id, points.id, 'three'),
    ).toThrow('Points takes a number.');
  });

  it('works out formulas, rollups, IDs and authors on tasks (#1166)', () => {
    const task = addTask('Port');
    const other = addTask('Ship');
    const points = databases.rows.addProperty(game, {
      name: 'Points',
      type: 'number',
    });
    const double = databases.rows.addProperty(game, {
      name: 'Double',
      type: 'formula',
      formula: 'prop("Points") * 2',
    });
    const id = databases.rows.addProperty(game, { name: 'Number', type: 'id' });
    const made = databases.rows.addProperty(game, {
      name: 'Made by',
      type: 'createdBy',
    });
    const edited = databases.rows.addProperty(game, {
      name: 'Edited by',
      type: 'editedBy',
    });
    const after = databases.rows.addProperty(game, {
      name: 'After',
      type: 'relation',
      relation: { to: 'tasks', projectId: game },
    });
    const sum = databases.rows.addProperty(game, {
      name: 'Points after',
      type: 'rollup',
      rollup: { relationId: after.id, propertyId: points.id, function: 'sum' },
    });
    expect(sum.options.rollup?.result).toEqual({ type: 'number' });

    databases.rows.setValue(task.id, points.id, 3);
    databases.rows.setValue(other.id, points.id, 5, AGENT_ORIGIN);
    databases.rows.setValue(task.id, after.id, [other.id]);
    const row = databases.rows.row(task.id);
    expect(row?.values).toEqual({
      [points.id]: 3,
      [double.id]: 6,
      [id.id]: Number(task.key.slice(2)),
      [after.id]: [other.id],
      [sum.id]: 5,
    });
    expect([row?.createdBy, row?.editedBy]).toEqual(['user', 'user']);
    const read = databases.rows.row(other.id);
    expect([read?.createdBy, read?.editedBy]).toEqual(['user', 'agent']);
    expect(read?.values[id.id]).toBe(Number(other.key.slice(2)));
    expect(made.type).toBe('createdBy');
    expect(edited.type).toBe('editedBy');
    // Only stored values ride on the task: the rest is worked out on read.
    expect(tasks.get(task.id).fieldValues).toEqual({
      [points.id]: 3,
      [after.id]: [other.id],
    });
    expect(() => databases.rows.setValue(task.id, double.id, 1)).toThrow(
      'Double is set by Ariadne.',
    );
    // A change to a linked task reaches the rollup's views.
    changes = [];
    databases.rows.setValue(other.id, points.id, 8);
    expect(changes).toContainEqual({ databaseId: game, rows: [task.id] });
    expect(databases.rows.row(task.id)?.values[sum.id]).toBe(8);
  });

  it('links tasks and a database’s rows both ways (#1166)', () => {
    const task = addTask('Port');
    const next = addTask('Ship');
    const releases = pages.create(null, 'Releases').id;
    pages.setDatabase(releases, true);
    const beta = pages.create(releases, 'Beta').id;
    const release = databases.rows.addProperty(game, {
      name: 'Release',
      type: 'relation',
      relation: { to: 'database', databaseId: releases, twoWay: true },
    });
    const back = databases
      .propertiesOf(releases)
      .find((p) => p.name === 'Game');
    expect(back?.options.relation).toEqual({
      to: 'tasks',
      projectId: game,
      partnerId: release.id,
    });
    const backId = back?.id ?? '';

    // From a task: the row shows the link back.
    changes = [];
    databases.rows.setValue(task.id, release.id, [beta]);
    expect(databases.rows.row(beta)?.values[backId]).toEqual([task.id]);
    expect(changes).toContainEqual({ databaseId: releases, rows: [beta] });

    // From a row: both tasks show it, and the task views hear of it.
    taskChanges = 0;
    databases.rows.setValue(beta, backId, [task.id, next.id]);
    expect(tasks.get(next.id).fieldValues[release.id]).toEqual([beta]);
    expect(taskChanges).toBeGreaterThan(0);
    databases.rows.setValue(beta, backId, [next.id]);
    expect(tasks.get(task.id).fieldValues[release.id]).toBeUndefined();

    // A rollup on the database reads a task property.
    const points = databases.rows.addProperty(game, {
      name: 'Points',
      type: 'number',
    });
    databases.rows.setValue(next.id, points.id, 2);
    const total = databases.rows.addProperty(releases, {
      name: 'Points',
      type: 'rollup',
      rollup: { relationId: backId, propertyId: points.id, function: 'sum' },
    });
    expect(databases.rows.row(beta)?.values[total.id]).toBe(2);

    // Only this project's tasks link.
    const tools = new ProjectStore(database.db, pages, tasks).create('Tools');
    const elsewhere = addTask('Other', tools.id);
    expect(() => databases.rows.setValue(beta, backId, [elsewhere.id])).toThrow(
      /links to a task of Game/,
    );

    // Deleting one side leaves the other linking one way.
    databases.properties.delete(release.id);
    expect(
      databases.propertiesOf(releases).find((p) => p.id === backId)?.options
        .relation,
    ).toEqual({ to: 'tasks', projectId: game });
  });

  it('keeps both sides in step through repeats, moves, restores and copies (#1166)', () => {
    const releases = pages.create(null, 'Releases').id;
    pages.setDatabase(releases, true);
    const beta = pages.create(releases, 'Beta').id;
    const release = databases.rows.addProperty(game, {
      name: 'Release',
      type: 'relation',
      relation: { to: 'database', databaseId: releases, twoWay: true },
    });
    const links = release.options.relation;
    const backId = links?.to === 'database' ? (links.partnerId ?? '') : '';
    const shown = () => databases.rows.row(beta)?.values[backId];

    // A repeating task's next copy links the row too.
    const playtest = addTask('Playtest');
    tasks.setFields(playtest.id, {
      repeat: { rule: 'daily', from: 'due' },
      fieldValues: { [release.id]: [beta] },
    });
    const moved = tasks.move(playtest.id, { status: 'done' });
    const copy = moved.find((t) => t.id !== playtest.id)?.id ?? '';
    expect(tasks.get(copy).fieldValues[release.id]).toEqual([beta]);
    expect(shown()).toEqual([playtest.id, copy]);

    // A task moved to another project takes its link off the row.
    const tools = new ProjectStore(database.db, pages, tasks).create('Tools');
    changes = [];
    tasks.setFields(playtest.id, { projectId: tools.id });
    expect(shown()).toEqual([copy]);
    expect(changes).toContainEqual({ databaseId: releases, rows: [beta] });

    // Agents link by title within the project only.
    addTask('Playtest', tools.id);
    databases.rows.setInput(
      [{ rowId: beta, values: { [backId]: ['Playtest'] } }],
      { origin: AGENT_ORIGIN },
    );
    expect(shown()).toEqual([copy]);

    // Deleting the task side and bringing it back pairs them again.
    const deleted = databases.properties.delete(release.id);
    databases.properties.restore(deleted);
    expect(
      databases.propertiesOf(releases).find((p) => p.id === backId)?.options
        .relation,
    ).toEqual({ to: 'tasks', projectId: game, partnerId: release.id });

    // A copy of the database links the tasks one way.
    const twin = databases.duplicate(releases, false, 'app').id;
    const copied = databases.propertiesOf(twin).find((p) => p.name === 'Game');
    expect(copied?.options.relation).toEqual({ to: 'tasks', projectId: game });
  });

  it('adds a two-way relation to a project’s tasks from a database (#1166)', () => {
    const task = addTask('Port');
    const releases = pages.create(null, 'Releases').id;
    pages.setDatabase(releases, true);
    const beta = pages.create(releases, 'Beta').id;
    const work = databases.rows.addProperty(releases, {
      name: 'Work',
      type: 'relation',
      relation: { to: 'database', databaseId: game, twoWay: true },
    });
    expect(work.options.relation).toMatchObject({
      to: 'tasks',
      projectId: game,
    });
    const back = databases.rows.row(task.id)?.properties.at(-1);
    expect(back?.name).toBe('Releases');
    databases.rows.setValue(beta, work.id, [task.id]);
    expect(databases.rows.row(task.id)?.values[back?.id ?? '']).toEqual([beta]);
    // Tasks to tasks, both ways, inside one project.
    const blocks = databases.rows.addProperty(game, {
      name: 'Blocks',
      type: 'relation',
      relation: { to: 'tasks', projectId: game, twoWay: true },
    });
    const blocked = databases.rows
      .row(task.id)
      ?.properties.find((p) => p.name === 'Game');
    const other = addTask('Ship');
    databases.rows.setValue(task.id, blocks.id, [other.id]);
    expect(databases.rows.row(other.id)?.values[blocked?.id ?? '']).toEqual([
      task.id,
    ]);
    expect(() =>
      databases.rows.addProperty(game, {
        name: 'Anything',
        type: 'relation',
        relation: { to: 'tasks', twoWay: true },
      }),
    ).toThrow(/Only a relation to a database.s rows or a project.s tasks/);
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
      migrationsFolder: migrationsBefore(dir, '0108_task_dates'),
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
