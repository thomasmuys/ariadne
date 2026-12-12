import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import { paragraph } from '../page-edit.ts';
import { PageStore } from '../pages.ts';
import { stateText } from '../search.ts';
import { Databases } from './databases.ts';
import type { DatabaseChange } from './properties.ts';

/* Changing many rows of a database at once (#998). */

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let changes: Omit<DatabaseChange, 'origin'>[];
let recipes: string;
let rows: string[];

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  databases = new Databases(database.db, pages);
  recipes = pages.create(null, 'Recipes').id;
  pages.setDatabase(recipes, true);
  rows = ['Soup', 'Bread', 'Salad', 'Cake'].map(
    (title) => pages.create(recipes, title).id,
  );
  changes = [];
  databases.onChange(({ databaseId, rows }) =>
    changes.push({ databaseId, rows }),
  );
});
afterEach(() => {
  pages.flushHistory();
  database.close();
});

const titles = () => databases.table(recipes).rows.map((row) => row.title);
const valuesOf = (propertyId: string) =>
  databases.table(recipes).rows.map((row) => row.values[propertyId] ?? null);

describe('adding rows together', () => {
  it('announces the committed rows once and keeps their authors and independent documents', () => {
    const minutes = databases.rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
    });
    const heard: string[][] = [];
    pages.onChange((change) => {
      if (change.kind === 'tree' && change.origin === AGENT_ORIGIN)
        heard.push(titles());
    });
    const added = databases.addRows(
      recipes,
      [
        { title: 'Tea', values: { Minutes: 5 }, blocks: [paragraph('Steep.')] },
        { title: 'Coffee', values: { Minutes: 3 }, blocks: [] },
      ],
      AGENT_ORIGIN,
    );
    expect(heard).toEqual([
      ['Soup', 'Bread', 'Salad', 'Cake', 'Tea', 'Coffee'],
    ]);
    expect(databases.table(recipes).rows.slice(-2)).toMatchObject([
      {
        id: added[0],
        createdBy: 'agent',
        editedBy: 'agent',
        values: { [minutes.id]: 5 },
      },
      {
        id: added[1],
        createdBy: 'agent',
        editedBy: 'agent',
        values: { [minutes.id]: 3 },
      },
    ]);
    expect(stateText(pages.load(added[0]!))).toBe('Steep.');
    expect(stateText(pages.load(added[1]!))).toBe('');
    expect(pages.search('Coffee').map((hit) => hit.id)).toEqual([added[1]]);
    // An edit by someone else still saves the initial values as a version.
    databases.rows.setValue(added[1]!, minutes.id, 4);
    expect(pages.history(added[1]!)).toMatchObject([{ author: 'agent' }]);
  });

  it('leaves no pages, search hits or events when a later row fails', () => {
    databases.rows.addProperty(recipes, { name: 'Minutes', type: 'number' });
    changes = [];
    const heard: string[] = [];
    pages.onChange((change) => heard.push(change.kind));
    expect(() =>
      databases.addRows(
        recipes,
        [
          { title: 'Tea', values: { Minutes: 5 }, blocks: [] },
          { title: 'Coffee', values: { Minutes: 'many' }, blocks: [] },
        ],
        AGENT_ORIGIN,
      ),
    ).toThrow('Minutes takes a number');
    expect(titles()).toEqual(['Soup', 'Bread', 'Salad', 'Cake']);
    expect(pages.search('Tea')).toEqual([]);
    expect(heard).toEqual([]);
    expect(changes).toEqual([]);
  });
});

describe('setting a value on many rows', () => {
  it('changes them in one go, says which changed and what they held', () => {
    const minutes = databases.rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
    });
    databases.rows.setValue(rows[1]!, minutes.id, 20);
    databases.rows.setValue(rows[2]!, minutes.id, 5);
    changes = [];

    const result = databases.rows.setMany({
      databaseId: recipes,
      rowIds: rows.slice(0, 3),
      propertyId: minutes.id,
      value: 5,
    });

    expect(valuesOf(minutes.id)).toEqual([5, 5, 5, null]);
    // Salad held 5 already: unchanged, and not named.
    expect(result).toEqual({
      changed: [rows[0], rows[1]],
      before: [
        { rowId: rows[0], value: null },
        { rowId: rows[1], value: 20 },
      ],
    });
    expect(changes).toEqual([
      { databaseId: recipes, rows: [rows[0], rows[1]] },
    ]);
  });

  it('changes no row when the value is bad, or a row is not its own', () => {
    const minutes = databases.rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
    });
    expect(() =>
      databases.rows.setMany({
        databaseId: recipes,
        rowIds: rows,
        propertyId: minutes.id,
        value: 'many',
      }),
    ).toThrow();
    const other = pages.create(null, 'Books').id;
    pages.setDatabase(other, true);
    const book = pages.create(other, 'Dune').id;
    changes = [];
    expect(() =>
      databases.rows.setMany({
        databaseId: recipes,
        rowIds: [rows[0]!, book],
        propertyId: minutes.id,
        value: 3,
      }),
    ).toThrow('different databases');
    expect(() =>
      databases.rows.setMany({
        databaseId: other,
        rowIds: [rows[0]!],
        propertyId: minutes.id,
        value: 3,
      }),
    ).toThrow('another database');
    expect(valuesOf(minutes.id)).toEqual([null, null, null, null]);
    expect(changes).toEqual([]);
  });

  it('takes a value off with null, and puts it back on undo', () => {
    const tag = databases.rows.addProperty(recipes, {
      name: 'Tag',
      type: 'text',
    });
    databases.rows.setValues(
      rows.map((rowId, at) => ({ rowId, values: { [tag.id]: `t${at}` } })),
    );
    const { before } = databases.rows.setMany({
      databaseId: recipes,
      rowIds: rows,
      propertyId: tag.id,
      value: null,
    });
    expect(valuesOf(tag.id)).toEqual([null, null, null, null]);

    // Someone else set Cake's meanwhile: it keeps that.
    databases.rows.setValue(rows[3]!, tag.id, 'mine');
    pages.delete(rows[2]!);
    changes = [];
    const back = databases.rows.undoSetMany({
      databaseId: recipes,
      propertyId: tag.id,
      value: null,
      before,
    });

    expect(back).toEqual([rows[0], rows[1]]);
    expect(valuesOf(tag.id)).toEqual(['t0', 't1', 'mine']);
    expect(changes).toEqual([{ databaseId: recipes, rows: back }]);
  });

  it('keeps each row’s words for search', () => {
    const tag = databases.rows.addProperty(recipes, {
      name: 'Tag',
      type: 'text',
    });
    databases.rows.setMany({
      databaseId: recipes,
      rowIds: rows.slice(1),
      propertyId: tag.id,
      value: 'crunchy',
    });
    expect(
      pages
        .search('crunchy')
        .map((hit) => hit.title)
        .sort(),
    ).toEqual(['Bread', 'Cake', 'Salad']);
  });
});

describe('duplicating rows', () => {
  it('copies each right after itself with its icon, text and values', () => {
    const minutes = databases.rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
    });
    const id = databases.rows.addProperty(recipes, { name: 'ID', type: 'id' });
    databases.rows.setValue(rows[0]!, minutes.id, 30);
    pages.setIcon(rows[2]!, '🥗');
    databases.addRows(
      recipes,
      [{ title: 'Tea', values: {}, blocks: [paragraph('Boil water.')] }],
      undefined,
    );
    const tea = databases.table(recipes).rows.at(-1)!.id;
    changes = [];

    const created = databases.duplicateRows(
      recipes,
      [rows[0]!, rows[2]!, tea],
      undefined,
    );

    expect(titles()).toEqual([
      'Soup',
      'Soup',
      'Bread',
      'Salad',
      'Salad',
      'Cake',
      'Tea',
      'Tea',
    ]);
    const table = databases.table(recipes).rows;
    const copy = table.find((row) => row.id === created[0]);
    expect(copy?.values[minutes.id]).toBe(30);
    // A new number, not the original's.
    expect(copy?.values[id.id]).toBe(6);
    expect(pages.list().find((p) => p.id === created[1])?.icon).toBe('🥗');
    expect(stateText(pages.load(created[2]!))).toBe('Boil water.');
    expect(changes.at(-1)).toEqual({ databaseId: recipes, rows: [created[0]] });
  });
});

describe('moving rows to the trash', () => {
  it('trashes them in one go and puts them back in their places', () => {
    const subpage = pages.create(rows[1]!, 'Crust').id;
    const deleted = databases.trashRows(
      recipes,
      [rows[1]!, rows[2]!],
      undefined,
    );
    expect(deleted.sort()).toEqual([rows[1], rows[2], subpage].sort());
    expect(titles()).toEqual(['Soup', 'Cake']);

    // Undo after another row moved between them.
    pages.move(rows[3]!, recipes, 0);
    const restored = databases.restoreRows(
      recipes,
      [rows[1]!, rows[2]!],
      undefined,
    );

    expect(restored).toEqual([rows[1], rows[2]]);
    expect(titles()).toEqual(['Cake', 'Bread', 'Salad', 'Soup']);
    expect(pages.list().some((p) => p.id === subpage)).toBe(true);
    // Back already: nothing to do the second time.
    expect(databases.restoreRows(recipes, [rows[1]!], undefined)).toEqual([]);
  });

  it('passes over pages that are not its rows, or went meanwhile', () => {
    const plain = pages.create(null, 'Plain').id;
    expect(databases.trashRows(recipes, [plain], undefined)).toEqual([]);
    expect(pages.list().some((p) => p.id === plain)).toBe(true);
    pages.trash.put(rows[0]!);
    // Undo of a duplicate whose copy someone deleted still takes the rest.
    expect(databases.trashRows(recipes, rows.slice(0, 2), undefined)).toEqual([
      rows[1],
    ]);
    expect(titles()).toHaveLength(2);
  });
});

describe('undo of an empty value', () => {
  it('puts back the values an empty text took off', () => {
    const tag = databases.rows.addProperty(recipes, {
      name: 'Tag',
      type: 'text',
    });
    databases.rows.setValue(rows[0]!, tag.id, 'crisp');
    const { before } = databases.rows.setMany({
      databaseId: recipes,
      rowIds: [rows[0]!],
      propertyId: tag.id,
      value: '',
    });
    expect(
      databases.rows.undoSetMany({
        databaseId: recipes,
        propertyId: tag.id,
        value: '',
        before,
      }),
    ).toEqual([rows[0]]);
  });
});
