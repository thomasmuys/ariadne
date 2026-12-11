import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageTrash } from '../page-trash.ts';
import { PageStore } from '../pages.ts';
import { PropertyChangeStore } from './property-changes.ts';
import { RowPropertyStore, type DatabaseChange } from './properties.ts';

let database: OpenedDatabase;
let pages: PageStore;
let rows: RowPropertyStore;
let shapes: PropertyChangeStore;
let changes: Omit<DatabaseChange, 'origin'>[];
let recipes: string;
let soup: string;
let bread: string;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  changes = [];
  const changed = ({ databaseId, rows }: DatabaseChange) =>
    changes.push({ databaseId, rows });
  rows = new RowPropertyStore(database.db, changed);
  shapes = new PropertyChangeStore(database.db, changed);
  recipes = pages.create(null, 'Recipes').id;
  pages.setDatabase(recipes, true);
  soup = pages.create(recipes, 'Soup').id;
  bread = pages.create(recipes, 'Bread').id;
});
afterEach(() => database.close());

const names = (row = soup) => rows.row(row)?.properties.map((p) => p.name);

describe('changing a database’s properties', () => {
  it('renames a property, refusing a name another one has', () => {
    const stage = rows.addProperty(recipes, { name: 'Stage', type: 'text' });
    rows.addProperty(recipes, { name: 'Notes', type: 'text' });
    changes = [];

    const { property, before } = shapes.change(stage.id, { name: 'Phase' });
    expect(property.name).toBe('Phase');
    expect(before).toBeNull();
    expect(names()).toEqual(['Phase', 'Notes']);
    expect(changes).toEqual([{ databaseId: recipes, rows: null }]);

    expect(() => shapes.change(stage.id, { name: 'notes' })).toThrow(
      'This database already has notes.',
    );
    // A change of case only is its own name.
    expect(shapes.change(stage.id, { name: 'PHASE' }).property.name).toBe(
      'PHASE',
    );
  });

  it('retypes text to a select and back, and undo brings every value back', () => {
    const kind = rows.addProperty(recipes, { name: 'Kind', type: 'text' });
    rows.setValue(soup, kind.id, 'Starter');
    rows.setValue(bread, kind.id, 'x'.repeat(60));
    expect(shapes.previewRetype(kind.id, 'select')).toEqual({ lost: 1 });

    const { property, before, lost } = shapes.change(kind.id, {
      type: 'select',
    });
    expect(lost).toBe(1);
    expect(property.options.choices?.map((c) => c.name)).toEqual(['Starter']);
    const starter = property.options.choices?.[0]?.id;
    expect(rows.row(soup)?.values[kind.id]).toBe(starter);
    expect(rows.row(bread)?.values[kind.id]).toBeUndefined();

    if (!before) throw new Error('A retype answers with what it was');
    shapes.restore(before);
    expect(rows.row(soup)?.properties[0]).toMatchObject({
      name: 'Kind',
      type: 'text',
    });
    expect(rows.row(soup)?.values[kind.id]).toBe('Starter');
    expect(rows.row(bread)?.values[kind.id]).toBe('x'.repeat(60));
  });

  it('keeps a number’s format apart from its values', () => {
    const minutes = rows.addProperty(recipes, {
      name: 'Minutes',
      type: 'number',
      options: { numberFormat: 'currency', currency: 'USD' },
    });
    rows.setValue(soup, minutes.id, 12);
    const plain = shapes.change(minutes.id, { options: {} });
    expect(plain.property.options).toEqual({});
    expect(plain.before).toBeNull();
    expect(rows.row(soup)?.values[minutes.id]).toBe(12);
    expect(() =>
      shapes.change(minutes.id, { type: 'text', options: {} }),
    ).toThrow('Only a number has a format.');
  });

  it('refuses to retype the times and authors Ariadne reads itself', () => {
    const made = rows.addProperty(recipes, {
      name: 'Made',
      type: 'createdTime',
    });
    expect(() => shapes.change(made.id, { type: 'date' })).toThrow(
      'Made is set by Ariadne',
    );
    expect(shapes.change(made.id, { name: 'Made on' }).property.name).toBe(
      'Made on',
    );
  });

  it('numbers the rows afresh when a property becomes an ID', () => {
    const code = rows.addProperty(recipes, { name: 'Code', type: 'text' });
    rows.setValue(soup, code.id, 'S');
    const { lost } = shapes.change(code.id, { type: 'id' });
    expect(lost).toBe(1);
    expect(rows.row(soup)?.values[code.id]).toBe(1);
    expect(rows.row(bread)?.values[code.id]).toBe(2);
  });

  it('duplicates a property with its values and options of its own', () => {
    const tags = rows.addProperty(recipes, {
      name: 'Tags',
      type: 'multiSelect',
    });
    rows.addProperty(recipes, { name: 'Notes', type: 'text' });
    const quick = rows.addChoice(tags.id, 'Quick');
    rows.setValue(soup, tags.id, [quick.id]);

    const copy = shapes.duplicate(tags.id);
    expect(copy.name).toBe('Tags 2');
    expect(names()).toEqual(['Tags', 'Tags 2', 'Notes']);
    const copied = copy.options.choices?.[0];
    expect(copied?.name).toBe('Quick');
    expect(copied?.id).not.toBe(quick.id);
    expect(rows.row(soup)?.values[copy.id]).toEqual([copied?.id]);
    expect(shapes.duplicate(tags.id).name).toBe('Tags 3');
  });

  it('moves a property, keeping the place inside the list', () => {
    const a = rows.addProperty(recipes, { name: 'A', type: 'text' });
    rows.addProperty(recipes, { name: 'B', type: 'text' });
    rows.addProperty(recipes, { name: 'C', type: 'text' });
    expect(shapes.move(a.id, 1).map((p) => p.name)).toEqual(['B', 'A', 'C']);
    expect(shapes.move(a.id, 99).map((p) => p.name)).toEqual(['B', 'C', 'A']);
    changes = [];
    shapes.move(a.id, 2);
    expect(changes).toEqual([]);
    expect(names()).toEqual(['B', 'C', 'A']);
  });

  it('deletes a property from every row, and undo puts it back in its place', () => {
    rows.addProperty(recipes, { name: 'A', type: 'text' });
    const stage = rows.addProperty(recipes, { name: 'Stage', type: 'status' });
    rows.addProperty(recipes, { name: 'C', type: 'text' });
    const doing = stage.options.choices?.[1]?.id ?? '';
    rows.setValue(soup, stage.id, doing);
    const trash = new PageTrash({
      db: database.db,
      changed: () => undefined,
      forget: () => undefined,
    });
    trash.put(bread);
    database.db.$client
      .prepare(
        'insert into page_property_values (page_id, property_id, value) values (?, ?, ?)',
      )
      .run(bread, stage.id, JSON.stringify(doing));

    const snapshot = shapes.delete(stage.id);
    expect(snapshot.position).toBe(1);
    expect(snapshot.values).toHaveLength(2);
    expect(names()).toEqual(['A', 'C']);

    shapes.restore(snapshot);
    expect(names()).toEqual(['A', 'Stage', 'C']);
    expect(rows.row(soup)?.values[stage.id]).toBe(doing);
    // The trashed row keeps its value for when it comes back.
    trash.untrash(bread);
    expect(rows.row(bread)?.values[stage.id]).toBe(doing);
  });

  it('restores only values of rows still in the database, under a free name', () => {
    const kind = rows.addProperty(recipes, { name: 'Kind', type: 'text' });
    rows.setValue(soup, kind.id, 'Starter');
    rows.setValue(bread, kind.id, 'Main');
    const snapshot = shapes.delete(kind.id);
    rows.addProperty(recipes, { name: 'Kind', type: 'number' });
    pages.move(bread, null, 0);
    const other = pages.create(null, 'Other').id;

    const back = shapes.restore({
      ...snapshot,
      values: [...snapshot.values, { rowId: other, value: 'Stray' }],
    });
    expect(back.name).toBe('Kind 2');
    expect(rows.row(soup)?.values[back.id]).toBe('Starter');
    const stored = database.db.$client
      .prepare('select page_id from page_property_values where property_id = ?')
      .all(back.id);
    expect(stored).toEqual([{ page_id: soup }]);
  });

  it('stops at 100 properties, for a duplicate and a restore too', () => {
    const first = rows.addProperty(recipes, { name: 'P0', type: 'text' });
    for (let n = 1; n < 100; n += 1) {
      rows.addProperty(recipes, { name: `P${n}`, type: 'text' });
    }
    const limit =
      'This database has 100 properties, the most it can have. Delete one to add another.';
    expect(() =>
      rows.addProperty(recipes, { name: 'More', type: 'text' }),
    ).toThrow(limit);
    expect(() => shapes.duplicate(first.id)).toThrow(limit);
    const snapshot = shapes.delete(first.id);
    rows.addProperty(recipes, { name: 'Another', type: 'text' });
    expect(() => shapes.restore(snapshot)).toThrow(limit);
  });
});
