import {
  MAX_PROPERTY_TEXT,
  propertyValueText,
  type DatabaseRow,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { calculate } from './calculate.ts';
import { asRead, fieldOf, type Field } from './fields.ts';
import { operatorsFor } from './operators.ts';
import { queryRows } from './query.ts';
import { rollUp, rollupFunctionsFor, rollupResult } from './rollup.ts';
import { BOOK_LIST, BOOKS, P } from './test-fixtures/table.ts';

/* Rollups (#1140): what they offer, come to, and how views read them. */

const title: Field = { id: 'title', name: 'Title', type: 'text', options: {} };
const words = (field: Field) => (value: PropertyValue) =>
  propertyValueText(field, value);
const rolled = (field: Field, fn: Parameters<typeof rollUp>[2]) =>
  rollUp(BOOK_LIST, field, fn, words(field));

describe('rollup functions', () => {
  it('offer what the related property can sum up', () => {
    expect(rollupFunctionsFor(P.price)).toEqual([
      'show',
      'count',
      'filled',
      'sum',
      'average',
      'min',
      'max',
      'range',
    ]);
    expect(rollupFunctionsFor(P.owned)).toEqual([
      'show',
      'count',
      'filled',
      'percent_checked',
    ]);
    expect(rollupFunctionsFor(P.read)).toEqual([
      'show',
      'count',
      'filled',
      'min',
      'max',
      'range',
    ]);
    expect(rollupFunctionsFor(P.id)).toEqual([
      'show',
      'count',
      'filled',
      'min',
      'max',
    ]);
    expect(rollupFunctionsFor(title)).toEqual(['show', 'count', 'filled']);
    expect(rollupFunctionsFor(P.authors)).toEqual([]);
  });

  it('come to a number in the related format, a date or words', () => {
    expect(rollupResult(P.price, 'sum')).toEqual({
      type: 'number',
      numberFormat: 'currency',
      currency: 'EUR',
    });
    expect(rollupResult(P.price, 'count')).toEqual({ type: 'number' });
    expect(rollupResult(P.id, 'max')).toEqual({ type: 'number' });
    expect(rollupResult(P.read, 'min')).toEqual({ type: 'date' });
    expect(rollupResult(P.read, 'range')).toEqual({ type: 'number' });
    expect(rollupResult(P.owned, 'percent_checked')).toEqual({
      type: 'number',
      numberFormat: 'percent',
    });
    expect(rollupResult(P.genre, 'show')).toEqual({ type: 'text' });
  });
});

describe('rolling up', () => {
  // Worked from test-fixtures/table.ts: pages 412, 1,200 and 88.
  it('matches a footer over the same rows', () => {
    expect(rolled(P.pages, 'sum')).toBe(1700);
    expect(rolled(P.pages, 'range')).toBe(1112);
    expect(rolled(P.pages, 'filled')).toBe(3);
    expect(rolled(title, 'count')).toBe(4);
    expect(rolled(P.owned, 'filled')).toBe(1);
    expect(rolled(P.owned, 'percent_checked')).toBe(
      calculate(BOOK_LIST, P.owned, 'percent_checked').value,
    );
    expect(rolled(P.read, 'min')).toEqual({ start: '2026-12-01' });
    expect(rolled(P.genre, 'show')).toBe('Novel, Essay, Poems');
    expect(rollUp([], P.pages, 'sum', words(P.pages))).toBeUndefined();
    expect(rollUp([], P.pages, 'count', words(P.pages))).toBe(0);
    expect(rolled(P.genre, 'sum')).toBeUndefined();
  });

  it('cuts shown values to what a value can hold', () => {
    const long = Array.from({ length: 300 }, (_, at) => ({
      ...BOOKS.dune,
      title: `A long title number ${at}`,
    }));
    const shown = rollUp(long, title, 'show', words(title));
    expect(typeof shown === 'string' && shown.length).toBe(MAX_PROPERTY_TEXT);
    expect(String(shown).endsWith('…')).toBe(true);
  });
});

describe('views over a rollup', () => {
  const total: Property = {
    id: '30000000-0000-4000-8000-000000000001',
    databaseId: P.pages.databaseId,
    name: 'Total',
    type: 'rollup',
    options: {
      rollup: {
        relationId: P.authors.id,
        propertyId: 'x',
        function: 'sum',
        result: { type: 'number', numberFormat: 'comma' },
      },
    },
  };
  const rows: DatabaseRow[] = [3, 12, undefined, 7].map((sum, at) => ({
    ...BOOK_LIST[at % BOOK_LIST.length],
    id: `40000000-0000-4000-8000-00000000000${at}`,
    title: `Row ${at}`,
    values: sum === undefined ? {} : { [total.id]: sum },
  })) as DatabaseRow[];

  it('read it as what it comes to; words until that is known', () => {
    expect(asRead(total)).toEqual({
      id: total.id,
      name: 'Total',
      type: 'number',
      options: { numberFormat: 'comma' },
    });
    const unknown = { ...total, options: {} };
    expect(fieldOf([unknown], total.id)?.type).toBe('text');
    expect(operatorsFor(asRead(total).type)).toContain('greater_than');
  });

  it('filter and sort it as a number', () => {
    const shown = queryRows(
      { properties: [total], rows },
      {
        filter: {
          join: 'and',
          items: [{ property: total.id, operator: 'greater_than', value: 5 }],
        },
        sorts: [{ property: total.id, direction: 'descending' }],
      },
    );
    expect(shown.map((row) => row.title)).toEqual(['Row 1', 'Row 3']);
  });
});
