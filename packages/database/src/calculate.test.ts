import type { Calculation } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { calculate, calculationsFor } from './calculate.ts';
import type { Field } from './fields.ts';
import { BOOK_LIST, BOOKS, P } from './test-fixtures/table.ts';

const title: Field = { id: 'title', name: 'Title', type: 'text', options: {} };

/** What `calculation` of `field` over all four books reads, in English. */
const text = (field: Field, calculation: Calculation, rows = BOOK_LIST) =>
  calculate(rows, field, calculation, { locale: 'en-US' }).text;

// Worked from test-fixtures/table.ts: pages 412, 1,200 and 88 (one blank),
// prices €12.50 and €7.50, one box ticked of four rows.
describe('calculations', () => {
  it('counts rows, empty and filled values and their percents', () => {
    expect(text(P.pages, 'count')).toBe('4');
    expect(text(P.pages, 'empty')).toBe('1');
    expect(text(P.pages, 'filled')).toBe('3');
    expect(text(P.pages, 'percent_empty')).toBe('25%');
    expect(text(P.price, 'percent_filled')).toBe('50%');
    expect(text(title, 'filled')).toBe('3');
    expect(text(P.notes, 'percent_filled', BOOK_LIST.slice(0, 3))).toBe(
      '66.7%',
    );
  });

  it('counts unique values, each option of a multi-select once', () => {
    expect(text(P.genre, 'unique')).toBe('3');
    // Gift, long; French, long: three options.
    expect(text(P.tags, 'unique')).toBe('3');
    expect(text(P.createdBy, 'unique')).toBe('2');
    // Words in any case, as filters read them: Dune and dune are one.
    expect(
      text(title, 'unique', [BOOKS.dune, { ...BOOKS.odes, title: ' dune' }]),
    ).toBe('1');
  });

  it('totals numbers as their property shows them', () => {
    expect(text(P.pages, 'sum')).toBe('1,700');
    expect(text(P.pages, 'average')).toBe('566.67');
    expect(text(P.pages, 'median')).toBe('412');
    expect(text(P.pages, 'min')).toBe('88');
    expect(text(P.pages, 'max')).toBe('1,200');
    expect(text(P.pages, 'range')).toBe('1,112');
    expect(text(P.price, 'sum')).toBe('€20.00');
    expect(text(P.price, 'median')).toBe('€10.00');
    // An ID reads plain, without its prefix.
    expect(text(P.id, 'max')).toBe('4');
    expect(text(P.id, 'sum')).toBe('');
    expect(calculate(BOOK_LIST, P.pages, 'sum').value).toBe(1700);
  });

  it('finds the earliest and latest dates and the days between', () => {
    expect(text(P.read, 'min')).toBe('2026-12-01');
    // Essais on the 10th at 9:30 ends latest; Dune's range ends on the 5th.
    expect(text(P.read, 'max')).toBe('2026-12-10 09:30');
    expect(text(P.read, 'range')).toBe('9 days');
    expect(text(P.created, 'min')).toBe('2026-12-01');
    expect(text(P.created, 'range')).toBe('3 days');
    expect(text(P.read, 'range', [BOOKS.essays])).toBe('0 days');
  });

  it('counts ticked and unticked boxes', () => {
    expect(text(P.owned, 'checked')).toBe('1');
    expect(text(P.owned, 'unchecked')).toBe('3');
    expect(text(P.owned, 'percent_checked')).toBe('25%');
  });

  it('is blank with nothing to total, or for a calculation the type lacks', () => {
    expect(text(P.pages, 'sum', [BOOKS.blank])).toBe('');
    expect(text(P.pages, 'percent_empty', [])).toBe('');
    expect(text(P.genre, 'sum')).toBe('');
    expect(calculate(BOOK_LIST, P.owned, 'empty')).toEqual({
      value: null,
      text: '',
    });
  });

  it('offers each type the calculations it has', () => {
    expect(calculationsFor('text')).toEqual([
      'count',
      'empty',
      'filled',
      'percent_empty',
      'percent_filled',
      'unique',
    ]);
    expect(calculationsFor('number')).toContain('median');
    expect(calculationsFor('date')).toEqual(
      expect.arrayContaining(['min', 'max', 'range']),
    );
    expect(calculationsFor('date')).not.toContain('sum');
    expect(calculationsFor('checkbox')).toEqual([
      'count',
      'checked',
      'unchecked',
      'percent_checked',
    ]);
    expect(calculationsFor('createdTime')).toEqual([
      'count',
      'unique',
      'min',
      'max',
      'range',
    ]);
  });
});
