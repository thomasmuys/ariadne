import type { Property } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { typicalMs } from '../../../../test-fixtures/timing.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { Databases } from './databases.ts';
import type { DatabaseChange } from './properties.ts';

/* Formula properties in the host (#913): set up, worked out and live. */

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let changes: Omit<DatabaseChange, 'origin'>[];
let items: string;
let rows: string[];
let price: Property;
let quantity: Property;
let done: Property;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  databases = new Databases(database.db, pages, new TaskStore(database.db));
  items = pages.create(null, 'Items').id;
  pages.setDatabase(items, true);
  rows = ['Paint', 'Roof', 'Lawn'].map(
    (title) => pages.create(items, title).id,
  );
  price = databases.rows.addProperty(items, {
    name: 'Price',
    type: 'number',
    options: { numberFormat: 'currency', currency: 'EUR' },
  });
  quantity = databases.rows.addProperty(items, {
    name: 'Quantity',
    type: 'number',
  });
  done = databases.rows.addProperty(items, { name: 'Done', type: 'checkbox' });
  const [paint = '', roof = '', lawn = ''] = rows;
  databases.rows.setValues([
    {
      rowId: paint,
      values: { [price.id]: 12.5, [quantity.id]: 4, [done.id]: true },
    },
    { rowId: roof, values: { [price.id]: 900, [quantity.id]: 1 } },
    { rowId: lawn, values: { [quantity.id]: 3 } },
  ]);
  changes = [];
  databases.onChange(({ databaseId, rows: changed }) =>
    changes.push({ databaseId, rows: changed }),
  );
});
afterEach(() => database.close());

const formula = (name: string, expression: string) =>
  databases.rows.addProperty(items, {
    name,
    type: 'formula',
    formula: expression,
  });

const valuesOf = (property: Property) =>
  databases.table(items).rows.map((row) => row.values[property.id]);

const read = (id: string) =>
  databases.table(items).properties.find((p) => p.id === id);

describe('setting up a formula', () => {
  it('stores its words and says what it gives', () => {
    const total = formula('Total', 'prop("Price") * prop("Quantity")');
    expect(total.options.formula).toEqual({
      expression: 'prop("Price") * prop("Quantity")',
      result: { type: 'number' },
    });
    expect(valuesOf(total)).toEqual([50, 900, undefined]);
  });

  it('refuses a formula with a mistake, in plain words', () => {
    expect(() => formula('Bad', 'prop("Prise") * 2')).toThrow(
      'This database has no property “Prise”. Did you mean Price?',
    );
    expect(() => formula('Self', 'prop("Self") + 1')).toThrow(
      'A formula can’t read itself.',
    );
    expect(() =>
      databases.rows.addProperty(items, { name: 'None', type: 'formula' }),
    ).toThrow('Write the formula');
    expect(() =>
      databases.rows.addProperty(items, {
        name: 'Text',
        type: 'text',
        formula: '1',
      }),
    ).toThrow('Only a formula has a formula.');
  });

  it('changes its words and format, with what it gives', () => {
    const total = formula('Total', 'prop("Price") * prop("Quantity")');
    const { property } = databases.properties.change(total.id, {
      formula: 'prop("Quantity") > 2',
    });
    expect(property.options.formula?.result).toEqual({ type: 'checkbox' });
    expect(valuesOf(total)).toEqual([true, undefined, true]);
    expect(() =>
      databases.properties.change(total.id, { formula: 'prop(' }),
    ).toThrow('The formula stops too soon');
    databases.properties.change(total.id, { formula: 'prop("Price") * 2' });
    databases.properties.change(total.id, {
      options: { numberFormat: 'currency', currency: 'EUR' },
    });
    expect(read(total.id)?.options).toEqual({
      numberFormat: 'currency',
      currency: 'EUR',
      formula: { expression: 'prop("Price") * 2', result: { type: 'number' } },
    });
    expect(() =>
      databases.properties.change(price.id, { formula: '1' }),
    ).toThrow('Price is no formula.');
  });

  it('can be neither retyped into nor typed in', () => {
    const total = formula('Total', '1');
    expect(() =>
      databases.properties.change(price.id, { type: 'formula' }),
    ).toThrow();
    expect(() =>
      databases.rows.setValues([
        { rowId: rows[0] ?? '', values: { [total.id]: 3 } },
      ]),
    ).toThrow('set by Ariadne');
  });
});

describe('formulas staying right', () => {
  it('follow a renamed property, and come back with a deleted one', () => {
    const total = formula('Total', 'prop("Price") * prop("Quantity")');
    databases.properties.change(price.id, { name: 'Cost "net"' });
    expect(read(total.id)?.options.formula?.expression).toBe(
      'prop("Cost \\"net\\"") * prop("Quantity")',
    );
    expect(valuesOf(total)).toEqual([50, 900, undefined]);
    const snapshot = databases.properties.delete(quantity.id);
    expect(read(total.id)?.options.formula).toMatchObject({
      problem: 'This database has no property “Quantity”.',
    });
    expect(valuesOf(total)).toEqual([undefined, undefined, undefined]);
    databases.properties.restore(snapshot);
    expect(valuesOf(total)).toEqual([50, 900, undefined]);
  });

  it('refuse a rename that would make a formula too long', () => {
    const long = Array.from({ length: 130 }, () => 'prop("Price")').join('+');
    const total = formula('Total', long);
    expect(() =>
      databases.properties.change(price.id, { name: 'P'.repeat(60) }),
    ).toThrow('would grow too long');
    expect(read(total.id)?.options.formula?.expression).toBe(long);
    expect(read(price.id)?.name).toBe('Price');
  });

  it('read other formulas and the title, and tell views when a row is renamed', () => {
    const total = formula('Total', 'prop("Price") * prop("Quantity")');
    const label = formula(
      'Label',
      'prop("Title") + ": " + format(prop("Total"))',
    );
    expect(valuesOf(label)).toEqual(['Paint: 50', 'Roof: 900', 'Lawn: ']);
    changes = [];
    pages.rename(rows[2] ?? '', 'Grass');
    expect(changes).toContainEqual({ databaseId: items, rows: [rows[2]] });
    expect(valuesOf(label)[2]).toBe('Grass: ');
    expect(valuesOf(total)[0]).toBe(50);
  });

  it('show on a row page and in a change’s answer', () => {
    const total = formula(
      'Total',
      'prop("Price") * prop("Quantity") + length(prop("Title"))',
    );
    expect(databases.rows.row(rows[0] ?? '')?.values[total.id]).toBe(55);
    const [answer] = databases.rows.setValues([
      { rowId: rows[0] ?? '', values: { [quantity.id]: 2 } },
    ]);
    expect(answer?.values[total.id]).toBe(30);
  });

  it('read a rollup, which a rollup over them can’t', () => {
    const projects = pages.create(null, 'Projects').id;
    pages.setDatabase(projects, true);
    const project = pages.create(projects, 'House').id;
    const linked = databases.rows.addProperty(projects, {
      name: 'Items',
      type: 'relation',
      relation: { to: 'database', databaseId: items },
    });
    databases.rows.setValues([
      { rowId: project, values: { [linked.id]: rows } },
    ]);
    databases.rows.addProperty(projects, {
      name: 'Spent',
      type: 'rollup',
      rollup: { relationId: linked.id, propertyId: price.id, function: 'sum' },
    });
    const vat = databases.rows.addProperty(projects, {
      name: 'With VAT',
      type: 'formula',
      formula: 'round(prop("Spent") * 1.21, 2)',
    });
    const total = formula('Total', 'prop("Price") * 2');
    expect(databases.table(projects).rows[0]?.values[vat.id]).toBe(1104.13);
    changes = [];
    databases.rows.setValues([
      { rowId: rows[1] ?? '', values: { [price.id]: 100 } },
    ]);
    expect(changes).toContainEqual({ databaseId: projects, rows: [project] });
    expect(databases.table(projects).rows[0]?.values[vat.id]).toBe(136.13);
    expect(() =>
      databases.rows.addProperty(projects, {
        name: 'Totals',
        type: 'rollup',
        rollup: {
          relationId: linked.id,
          propertyId: total.id,
          function: 'sum',
        },
      }),
    ).toThrow('A rollup can’t read Total'.replace('’', "'"));
  });
});

describe('formulas at scale', () => {
  it('work out 1,000 rows quickly', () => {
    const many = Array.from(
      { length: 1_000 },
      (_, at) => pages.create(items, `Row ${at}`).id,
    );
    databases.rows.setValues(
      many.map((rowId, at) => ({
        rowId,
        values: { [price.id]: at, [quantity.id]: at % 7 },
      })),
    );
    formula('Total', 'prop("Price") * prop("Quantity")');
    formula('Big', 'if(prop("Total") > 1000, "big", "small")');
    expect(typicalMs(() => databases.table(items))).toBeLessThan(300);
  });
});
