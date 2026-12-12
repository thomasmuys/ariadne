import type { Property, RollupInput } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { typicalMs } from '../../../../test-fixtures/timing.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { Databases } from './databases.ts';
import type { DatabaseChange } from './properties.ts';

/* Rollups over relations (#1140): what they come to, and staying live. */

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let databases: Databases;
let changes: Omit<DatabaseChange, 'origin'>[];
let projects: string;
let items: string;
let projectRows: string[];
let itemRows: string[];
let linked: Property;
let hours: Property;
let done: Property;
let due: Property;
let kind: Property;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  databases = new Databases(database.db, pages, tasks);
  projects = pages.create(null, 'Projects').id;
  items = pages.create(null, 'Items').id;
  pages.setDatabase(projects, true);
  pages.setDatabase(items, true);
  projectRows = ['House', 'Garden'].map(
    (title) => pages.create(projects, title).id,
  );
  itemRows = ['Paint', 'Roof', 'Lawn'].map(
    (title) => pages.create(items, title).id,
  );
  const add = (name: string, type: Property['type']) =>
    databases.rows.addProperty(
      items,
      type === 'number'
        ? { name, type, options: { numberFormat: 'currency', currency: 'EUR' } }
        : { name, type },
    );
  hours = add('Cost', 'number');
  done = add('Done', 'checkbox');
  due = add('Due', 'date');
  kind = databases.rows.addProperty(items, {
    name: 'Kind',
    type: 'select',
    choices: ['Inside', 'Outside'],
  });
  linked = databases.rows.addProperty(projects, {
    name: 'Items',
    type: 'relation',
    relation: { to: 'database', databaseId: items },
  });
  const [paint = '', roof = '', lawn = ''] = itemRows;
  const choice = (name: string) =>
    databases
      .table(items)
      .properties.find((p) => p.id === kind.id)
      ?.options.choices?.find((c) => c.name === name)?.id ?? '';
  databases.rows.setValues([
    {
      rowId: paint,
      values: {
        [hours.id]: 120,
        [done.id]: true,
        [due.id]: { start: '2026-12-20' },
        [kind.id]: choice('Inside'),
      },
    },
    {
      rowId: roof,
      values: {
        [hours.id]: 900,
        [due.id]: { start: '2026-12-10', end: '2026-12-12' },
        [kind.id]: choice('Outside'),
      },
    },
    { rowId: lawn, values: { [hours.id]: 30, [done.id]: true } },
  ]);
  databases.rows.setValues([
    { rowId: projectRows[0] ?? '', values: { [linked.id]: [paint, roof] } },
    { rowId: projectRows[1] ?? '', values: { [linked.id]: [lawn] } },
  ]);
  changes = [];
  databases.onChange(({ databaseId, rows }) =>
    changes.push({ databaseId, rows }),
  );
});
afterEach(() => database.close());

const rollup = (
  name: string,
  propertyId: string,
  fn: RollupInput['function'],
  relationId = linked.id,
) =>
  databases.rows.addProperty(projects, {
    name,
    type: 'rollup',
    rollup: { relationId, propertyId, function: fn },
  });

const valuesOf = (property: Property) =>
  databases.table(projects).rows.map((row) => row.values[property.id]);

describe('what a rollup comes to', () => {
  it('sums, counts and ranges the linked rows, as their property reads', () => {
    const sum = rollup('Total', hours.id, 'sum');
    expect(sum.options.rollup?.result).toEqual({
      type: 'number',
      numberFormat: 'currency',
      currency: 'EUR',
    });
    expect(valuesOf(sum)).toEqual([1020, 30]);
    expect(valuesOf(rollup('Mean', hours.id, 'average'))).toEqual([510, 30]);
    expect(valuesOf(rollup('Least', hours.id, 'min'))).toEqual([120, 30]);
    expect(valuesOf(rollup('Most', hours.id, 'max'))).toEqual([900, 30]);
    expect(valuesOf(rollup('Spread', hours.id, 'range'))).toEqual([780, 0]);
    expect(valuesOf(rollup('Count', 'title', 'count'))).toEqual([2, 1]);
    expect(valuesOf(rollup('Dated', due.id, 'filled'))).toEqual([2, 0]);
  });

  it('reads ticks as a percent and dates as days', () => {
    const ticked = rollup('Done %', done.id, 'percent_checked');
    expect(ticked.options.rollup?.result).toEqual({
      type: 'number',
      numberFormat: 'percent',
    });
    expect(valuesOf(ticked)).toEqual([50, 100]);
    const first = rollup('First due', due.id, 'min');
    expect(first.options.rollup?.result).toEqual({ type: 'date' });
    expect(valuesOf(first)).toEqual([{ start: '2026-12-10' }, undefined]);
    expect(valuesOf(rollup('Last due', due.id, 'max'))).toEqual([
      { start: '2026-12-20' },
      undefined,
    ]);
    expect(valuesOf(rollup('Due span', due.id, 'range'))).toEqual([
      10,
      undefined,
    ]);
  });

  it('shows values in words: titles, options, numbers as they read', () => {
    expect(valuesOf(rollup('Names', 'title', 'show'))).toEqual([
      'Paint, Roof',
      'Lawn',
    ]);
    expect(valuesOf(rollup('Kinds', kind.id, 'show'))).toEqual([
      'Inside, Outside',
      undefined,
    ]);
    expect(valuesOf(rollup('Costs', hours.id, 'show'))).toEqual([
      '€120.00, €900.00',
      '€30.00',
    ]);
  });

  it('shows on a row page and leaves out links in the trash', () => {
    const count = rollup('Count', 'title', 'count');
    pages.trash.put(itemRows[1] ?? '');
    expect(databases.rows.row(projectRows[0] ?? '')?.values[count.id]).toBe(1);
  });

  it('counts tasks and pages through relations to them', () => {
    const todo = ['Buy paint', 'Call roofer'].map(
      (title) => tasks.create(title).id,
    );
    const toTasks = databases.rows.addProperty(projects, {
      name: 'Tasks',
      type: 'relation',
      relation: { to: 'tasks' },
    });
    databases.rows.setValue(projectRows[0] ?? '', toTasks.id, todo);
    const count = rollup('Open', 'title', 'count', toTasks.id);
    const names = rollup('Todo', 'title', 'show', toTasks.id);
    expect(valuesOf(count)).toEqual([2, 0]);
    expect(valuesOf(names)).toEqual(['Buy paint, Call roofer', undefined]);
  });
});

describe('setting a rollup up', () => {
  it('refuses a relation it does not have, a property or function that does not fit', () => {
    expect(() => rollup('Bad', hours.id, 'sum', hours.id)).toThrow(
      'reads through a relation',
    );
    expect(() => rollup('Bad', crypto.randomUUID(), 'sum')).toThrow(
      'have no property',
    );
    expect(() => rollup('Bad', kind.id, 'sum')).toThrow(
      "Sum can't sum up Kind",
    );
    const notes = databases.rows.addProperty(items, {
      name: 'Notes',
      type: 'relation',
      relation: { to: 'pages' },
    });
    expect(() => rollup('Bad', notes.id, 'count')).toThrow(
      "A rollup can't read Notes",
    );
    expect(() =>
      databases.rows.addProperty(projects, { name: 'Bad', type: 'rollup' }),
    ).toThrow('Say which relation');
    // A rollup over a rollup would read values never worked out there.
    const back = databases.rows.addProperty(items, {
      name: 'Up',
      type: 'relation',
      relation: { to: 'database', databaseId: projects },
    });
    const inner = databases.rows.addProperty(items, {
      name: 'Inner',
      type: 'rollup',
      rollup: { relationId: back.id, propertyId: 'title', function: 'count' },
    });
    expect(() => rollup('Bad', inner.id, 'count')).toThrow(
      "A rollup can't read Inner",
    );
    const edited = databases.rows.addProperty(items, {
      name: 'Edited',
      type: 'editedTime',
    });
    expect(() => rollup('Bad', edited.id, 'max')).toThrow(
      "A rollup can't read Edited",
    );
  });

  it('changes what it reads, and refuses a retype into one', () => {
    const total = rollup('Total', hours.id, 'sum');
    const { property } = databases.properties.change(total.id, {
      rollup: {
        relationId: linked.id,
        propertyId: done.id,
        function: 'filled',
      },
    });
    expect(property.options.rollup).toMatchObject({
      propertyId: done.id,
      function: 'filled',
      result: { type: 'number' },
    });
    expect(valuesOf(property)).toEqual([1, 1]);
    const text = databases.rows.addProperty(projects, {
      name: 'Note',
      type: 'text',
    });
    expect(() =>
      databases.properties.change(text.id, { type: 'rollup' }),
    ).toThrow('Add a new property instead');
    expect(() =>
      databases.properties.change(text.id, {
        rollup: {
          relationId: linked.id,
          propertyId: 'title',
          function: 'count',
        },
      }),
    ).toThrow('is no rollup');
  });

  it('stays empty once its relation or property is deleted, and back with Undo', () => {
    const total = rollup('Total', hours.id, 'sum');
    const snapshot = databases.properties.delete(hours.id);
    const after = databases.table(projects);
    expect(
      after.properties.find((p) => p.id === total.id)?.options.rollup?.result,
    ).toBeUndefined();
    expect(after.rows.map((row) => row.values[total.id])).toEqual([
      undefined,
      undefined,
    ]);
    databases.properties.restore(snapshot);
    expect(valuesOf(total)).toEqual([1020, 30]);
    expect(() =>
      databases.rows.setValue(projectRows[0] ?? '', total.id, 5),
    ).toThrow('set by Ariadne');
  });
});

describe('staying live', () => {
  it('tells views of the rows linking a related row that changed', () => {
    rollup('Total', hours.id, 'sum');
    changes = [];
    databases.rows.setValue(itemRows[2] ?? '', hours.id, 45);
    expect(changes).toContainEqual({
      databaseId: projects,
      rows: [projectRows[1]],
    });
    expect(
      valuesOf(databases.table(projects).properties.at(-1) as Property),
    ).toEqual([1020, 45]);
  });

  it('tells them when a related row is renamed, trashed or put back', () => {
    rollup('Names', 'title', 'show');
    changes = [];
    pages.rename(itemRows[0] ?? '', 'Walls');
    expect(changes).toContainEqual({
      databaseId: projects,
      rows: [projectRows[0]],
    });
    changes = [];
    pages.trash.put(itemRows[2] ?? '');
    expect(changes).toContainEqual({
      databaseId: projects,
      rows: [projectRows[1]],
    });
  });

  it('tells them when a linked task changes', () => {
    const todo = tasks.create('Buy paint');
    const toTasks = databases.rows.addProperty(projects, {
      name: 'Tasks',
      type: 'relation',
      relation: { to: 'tasks' },
    });
    databases.rows.setValue(projectRows[1] ?? '', toTasks.id, [todo.id]);
    rollup('Todo', 'title', 'show', toTasks.id);
    changes = [];
    tasks.rename(todo.id, 'Buy grass seed');
    expect(changes).toContainEqual({
      databaseId: projects,
      rows: [projectRows[1]],
    });
  });

  it('says nothing about databases without rollups over what changed', () => {
    changes = [];
    databases.rows.setValue(itemRows[2] ?? '', hours.id, 45);
    expect(changes).toEqual([{ databaseId: items, rows: [itemRows[2]] }]);
  });
});

// 5,000 rows, with a rollup over a relation, are timed in `pnpm check:slow`;
// here 1,000 keep the setup quick on a busy CI runner (docs/lessons.md).
describe('at scale', () => {
  it('reads 1,000 rows, each rolling up three of 1,000, in budget', () => {
    const blank = (title: string) => ({ title, values: {}, blocks: [] });
    const count = 1_000;
    const titles = Array.from({ length: count }, (_, at) => `Row ${at}`);
    const added = databases.addRows(items, titles.map(blank), undefined);
    databases.rows.setValues(
      added.map((rowId, at) => ({ rowId, values: { [hours.id]: at } })),
    );
    const owners = databases.addRows(projects, titles.map(blank), undefined);
    databases.rows.setValues(
      owners.map((rowId, at) => ({
        rowId,
        values: {
          [linked.id]: [0, 1, 2].map(
            (step) => added[(at + step) % count] ?? '',
          ),
        },
      })),
    );
    const total = rollup('Total', hours.id, 'sum');
    const ms = typicalMs(() => databases.table(projects), 3);
    const last = databases.table(projects).rows.at(-1);
    expect(last?.values[total.id]).toBe(count - 1 + 0 + 1);
    // About 35 ms here and 170 ms on a busy CI runner: this guards against
    // a read that grows with rows times links; check:slow holds the budget.
    expect(ms).toBeLessThan(400);
    // One related row changed reads again only the rows linking it.
    changes = [];
    databases.rows.setValue(added[5] ?? '', hours.id, 1);
    expect(changes).toContainEqual({
      databaseId: projects,
      rows: expect.arrayContaining([owners[3], owners[4], owners[5]]),
    });
    let cost = 0;
    const setOne = typicalMs(() =>
      databases.rows.setValue(added[7] ?? '', hours.id, (cost += 1)),
    );
    let name = 0;
    const rename = typicalMs(() =>
      pages.rename(added[7] ?? '', `Renamed ${(name += 1)}`),
    );
    expect(setOne).toBeLessThan(150);
    expect(rename).toBeLessThan(150);
  });
});
