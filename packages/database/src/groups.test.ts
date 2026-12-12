import { describe, expect, it } from 'vitest';
import { groupRows, NO_GROUP, valueForGroup } from './groups.ts';
import { BOOK_LIST, BOOKS, P, titles } from './test-fixtures/table.ts';

/* Rows in groups (#909), worked out by hand from test-fixtures/table.ts. */

const month = { dates: 'month' as const };

/** Each group's name and the titles of its rows. */
const shape = (groups: ReturnType<typeof groupRows>) =>
  groups.map((group) => [group.name, titles(group.rows)]);

describe('groupRows', () => {
  it('puts rows under each option, nothing set first, empty options kept', () => {
    expect(shape(groupRows(BOOK_LIST, P.stage, month))).toEqual([
      ['No Stage', ['odes', '  ']],
      ['Want', []],
      ['Reading', ['Essais']],
      ['Read', ['Dune']],
    ]);
  });

  it('puts a multi-select row under each of its options', () => {
    expect(shape(groupRows(BOOK_LIST, P.tags, month))).toEqual([
      ['No Tags', ['odes', '  ']],
      ['Gift', ['Dune']],
      ['French', ['Essais']],
      ['Long', ['Dune', 'Essais']],
    ]);
  });

  it('splits a checkbox into not ticked and ticked', () => {
    expect(shape(groupRows(BOOK_LIST, P.owned, month))).toEqual([
      ['Not ticked', ['Essais', 'odes', '  ']],
      ['Ticked', ['Dune']],
    ]);
  });

  it('groups dates by the start’s week, month or year, nothing set last', () => {
    const byWeek = groupRows(BOOK_LIST, P.read, { dates: 'week' });
    // 1 Dec 2026 is a Tuesday, in the week from Monday 30 Nov.
    expect(byWeek.map((g) => [g.key, titles(g.rows)])).toEqual([
      ['2026-11-30', ['Dune']],
      ['2026-12-07', ['Essais']],
      [NO_GROUP, ['odes', '  ']],
    ]);
    expect(byWeek[0]?.name).toMatch(/^Week of /);
    const byYear = groupRows(BOOK_LIST, P.read, { dates: 'year' });
    expect(byYear.map((g) => g.key)).toEqual(['2026-01-01', NO_GROUP]);
    expect(byYear[0]?.name).toBe('2026');
  });

  it('groups by who made a row, in the app’s order and words', () => {
    expect(shape(groupRows(BOOK_LIST, P.createdBy, month))).toEqual([
      ['You', ['Dune', 'odes', '  ']],
      ['Assistant', ['Essais']],
    ]);
  });

  it('keeps the view’s order and can hide empty groups', () => {
    const groups = groupRows(BOOK_LIST, P.stage, {
      ...month,
      order: ['read', 'want'],
      hideEmpty: true,
    });
    expect(groups.map((g) => g.key)).toEqual(['read', NO_GROUP, 'reading']);
  });
});

describe('valueForGroup', () => {
  it('sets a select or status to the group’s option, or clears it', () => {
    expect(valueForGroup(BOOKS.dune, P.stage, 'read', 'want')).toBe('want');
    expect(valueForGroup(BOOKS.dune, P.stage, 'read', NO_GROUP)).toBeNull();
    expect(valueForGroup(BOOKS.dune, P.stage, 'read', 'read')).toBeUndefined();
  });

  it('swaps one option of a multi-select for another', () => {
    expect(valueForGroup(BOOKS.dune, P.tags, 'gift', 'french')).toEqual([
      'long',
      'french',
    ]);
    expect(valueForGroup(BOOKS.dune, P.tags, 'gift', 'long')).toEqual(['long']);
    expect(valueForGroup(BOOKS.odes, P.tags, NO_GROUP, 'gift')).toEqual([
      'gift',
    ]);
    expect(valueForGroup(BOOKS.essays, P.tags, 'french', NO_GROUP)).toEqual([
      'long',
    ]);
  });

  it('ticks or unticks a checkbox', () => {
    expect(valueForGroup(BOOKS.odes, P.owned, 'false', 'true')).toBe(true);
    expect(valueForGroup(BOOKS.dune, P.owned, 'true', 'false')).toBe(false);
  });

  it('moves a date to the group’s first day, keeping its time and length', () => {
    expect(
      valueForGroup(BOOKS.dune, P.read, '2026-12-01', '2027-01-01'),
    ).toEqual({ start: '2027-01-01', end: '2027-01-05' });
    expect(
      valueForGroup(BOOKS.essays, P.read, '2026-12-01', '2026-11-01'),
    ).toEqual({ start: '2026-11-01T09:30' });
    expect(valueForGroup(BOOKS.odes, P.read, NO_GROUP, '2026-12-07')).toEqual({
      start: '2026-12-07',
    });
  });

  it('refuses what Ariadne sets', () => {
    expect(
      valueForGroup(BOOKS.dune, P.createdBy, 'user', 'ai'),
    ).toBeUndefined();
  });
});
