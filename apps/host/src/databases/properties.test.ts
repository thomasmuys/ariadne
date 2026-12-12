import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { AGENT_ORIGIN, AI_ORIGIN } from '../origins.ts';
import { PageStore } from '../pages.ts';
import { RowPropertyStore, type DatabaseChange } from './properties.ts';

let database: OpenedDatabase;
let pages: PageStore;
let rows: RowPropertyStore;
let changes: Omit<DatabaseChange, 'origin'>[];
let recipes: string;
let soup: string;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  changes = [];
  rows = new RowPropertyStore(database.db, ({ databaseId, rows }) =>
    changes.push({ databaseId, rows }),
  );
  recipes = pages.create(null, 'Recipes').id;
  pages.setDatabase(recipes, true);
  soup = pages.create(recipes, 'Soup').id;
});
afterEach(() => database.close());

describe('a row page’s properties', () => {
  it('reads only for live subpages of a database', () => {
    const plain = pages.create(null, 'Plain').id;
    const child = pages.create(plain, 'Child').id;
    expect(rows.row(plain)).toBeNull();
    expect(rows.row(child)).toBeNull();
    expect(rows.row(recipes)).toBeNull();

    const row = rows.row(soup);
    expect(row).toMatchObject({
      databaseId: recipes,
      properties: [],
      values: {},
      createdBy: 'user',
      editedBy: 'user',
    });

    pages.setDatabase(recipes, false);
    expect(rows.row(soup)).toBeNull();
  });

  it('adds properties in order, with a status’s starting options', () => {
    const stage = rows.addProperty(recipes, { name: 'Stage', type: 'status' });
    const time = rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
      options: { numberFormat: 'currency', currency: 'USD' },
    });

    expect(rows.row(soup)?.properties.map((p) => p.name)).toEqual([
      'Stage',
      'Minutes',
    ]);
    expect(
      stage.options.choices?.map(({ name, group }) => [name, group]),
    ).toEqual([
      ['Not started', 'todo'],
      ['In progress', 'doing'],
      ['Done', 'done'],
    ]);
    expect(time.options).toEqual({ numberFormat: 'currency', currency: 'USD' });
    expect(changes).toEqual([
      { databaseId: recipes, rows: null },
      { databaseId: recipes, rows: null },
    ]);
  });

  it('refuses a second property of the same name, and pages that are not databases', () => {
    rows.addProperty(recipes, { name: 'Stage', type: 'select' });
    expect(() =>
      rows.addProperty(recipes, { name: 'stage', type: 'text' }),
    ).toThrow('This database already has stage.');
    expect(() =>
      rows.addProperty(soup, { name: 'Stage', type: 'text' }),
    ).toThrow('That page is not a database.');
  });

  it('sets, changes and takes off values, and says who changed the row', () => {
    const minutes = rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
    });
    changes = [];

    const set = rows.setValue(soup, minutes.id, 25, AGENT_ORIGIN);
    expect(set.values).toEqual({ [minutes.id]: 25 });
    expect(set.editedBy).toBe('agent');
    expect(set.createdBy).toBe('user');
    expect(changes).toEqual([{ databaseId: recipes, rows: [soup] }]);

    // The same value again changes nothing and tells nobody.
    rows.setValue(soup, minutes.id, 25);
    expect(changes).toHaveLength(1);

    const cleared = rows.setValue(soup, minutes.id, null);
    expect(cleared.values).toEqual({});
    expect(cleared.editedBy).toBe('user');
    expect(changes).toHaveLength(2);
  });

  it('refuses values the property can’t hold and properties of another database', () => {
    const minutes = rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
    });
    expect(() => rows.setValue(soup, minutes.id, 'lots')).toThrow(
      'Minutes takes a number.',
    );

    const books = pages.create(null, 'Books').id;
    pages.setDatabase(books, true);
    const dune = pages.create(books, 'Dune').id;
    expect(() => rows.setValue(dune, minutes.id, 3)).toThrow(
      'Minutes is a property of another database.',
    );
    expect(() => rows.setValue(recipes, minutes.id, 3)).toThrow(
      'That page is not a row of a database.',
    );
  });

  it('adds options while picking, once per name, with a colour each', () => {
    const tags = rows.addProperty(recipes, {
      name: 'Tags',
      type: 'multiSelect',
    });
    const quick = rows.addChoice(tags.id, 'Quick');
    const again = rows.addChoice(tags.id, 'quick');
    const vegan = rows.addChoice(tags.id, 'Vegan');

    expect(again).toEqual(quick);
    expect(quick.color).toBe('gray');
    expect(vegan.color).toBe('red');
    const set = rows.setValue(soup, tags.id, [vegan.id, quick.id]);
    expect(set.values[tags.id]).toEqual([vegan.id, quick.id]);

    const stage = rows.addProperty(recipes, { name: 'Stage', type: 'status' });
    expect(rows.addChoice(stage.id, 'Waiting').group).toBe('todo');
    const minutes = rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
    });
    expect(() => rows.addChoice(minutes.id, 'Fast')).toThrow(
      'Minutes has no options.',
    );
  });

  it('numbers rows in their order, and rows added later after the highest', () => {
    const bread = pages.create(recipes, 'Bread').id;
    pages.move(bread, recipes, 0);
    const id = rows.addProperty(recipes, { name: 'ID', type: 'id' });

    expect(rows.row(bread)?.values[id.id]).toBe(1);
    expect(rows.row(soup)?.values[id.id]).toBe(2);
    for (let i = 0; i < 9; i++) pages.create(recipes, `Row ${i}`);
    const late = pages.create(recipes, 'Late').id;
    expect(rows.row(late)?.values[id.id]).toBe(12);
    expect(() => rows.setValue(late, id.id, 3)).toThrow(
      'ID is set by Ariadne.',
    );
    expect(() => rows.setValue(late, id.id, null)).toThrow(
      'ID is set by Ariadne.',
    );
    expect(rows.row(late)?.values[id.id]).toBe(12);
  });

  it('numbers rows only when the row read has no ID, and says so', () => {
    const id = rows.addProperty(recipes, { name: 'ID', type: 'id' });
    changes = [];
    expect(rows.row(soup)?.values[id.id]).toBe(1);
    expect(changes).toEqual([]);
    const bread = pages.create(recipes, 'Bread').id;
    expect(rows.row(bread)?.values[id.id]).toBe(2);
    expect(changes).toEqual([{ databaseId: recipes, rows: null }]);
  });

  it('stores an emptied multi-select as no value', () => {
    const tags = rows.addProperty(recipes, {
      name: 'Tags',
      type: 'multiSelect',
    });
    const quick = rows.addChoice(tags.id, 'Quick');
    rows.setValue(soup, tags.id, [quick.id]);
    expect(rows.setValue(soup, tags.id, []).values).toEqual({});
  });

  it('shows only the values of the database the row is in now', () => {
    const minutes = rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
    });
    rows.setValue(soup, minutes.id, 20);
    const books = pages.create(null, 'Books').id;
    pages.setDatabase(books, true);
    pages.move(soup, books, 0);
    expect(rows.row(soup)?.values).toEqual({});
    pages.move(soup, recipes, 0);
    expect(rows.row(soup)?.values).toEqual({ [minutes.id]: 20 });
  });
});

describe('who made and changed a page', () => {
  it('follows creating, renaming and editing', () => {
    const page = pages.create(recipes, 'Stew', AI_ORIGIN).id;
    expect(rows.row(page)).toMatchObject({ createdBy: 'ai', editedBy: 'ai' });
    pages.rename(page, 'Beef stew', 'app');
    expect(rows.row(page)).toMatchObject({ createdBy: 'ai', editedBy: 'user' });
  });
});
