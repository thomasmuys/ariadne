import {
  DEFAULT_VIEW_SETTINGS,
  type DatabaseRow,
  type DatabaseViewSettings,
  type Property,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  conditionOn,
  conditionText,
  itemText,
  withOperator,
} from './filter-words.ts';
import { movedSort, sortText } from './sorts.ts';
import { shownRows } from './shown-rows.ts';
import { orderedProperties, shownProperties } from '@ariadne/database';
import { withColumnAt, withHidden, withWidth } from './view-columns.ts';

const property = (
  id: string,
  name: string,
  type: Property['type'] = 'text',
  options: Property['options'] = {},
): Property => ({ id, databaseId: 'db', name, type, options });

const A = property('a', 'Stage', 'select', {
  choices: [{ id: 'c1', name: 'Done' }],
});
const B = property('b', 'Minutes', 'number');
const C = property('c', 'Served', 'date');
const D = property('d', 'Notes');
const ALL = [A, B, C, D];

const settings = (more: Partial<DatabaseViewSettings> = {}) => ({
  ...DEFAULT_VIEW_SETTINGS,
  ...more,
});
const ids = (list: readonly { id: string }[]) => list.map((p) => p.id);

const row = (
  id: string,
  title: string,
  values: DatabaseRow['values'],
): DatabaseRow => ({
  id,
  title,
  values,
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
  createdBy: 'user',
  editedBy: 'user',
});

describe('a view’s columns', () => {
  it('follows the view’s order, then properties added since', () => {
    expect(ids(orderedProperties(ALL, { order: ['c', 'gone', 'a'] }))).toEqual([
      'c',
      'a',
      'b',
      'd',
    ]);
    expect(
      ids(shownProperties(ALL, { order: ['c', 'a'], hidden: ['a', 'd'] })),
    ).toEqual(['c', 'b']);
  });

  it('moves a column among those shown, hidden ones keeping their places', () => {
    const start = settings({ order: ['a', 'b', 'c', 'd'], hidden: ['b'] });
    // Shown: a, c, d. Move d to the front.
    const moved = withColumnAt(start, ALL, 'd', 0);
    expect(moved.order).toEqual(['d', 'b', 'a', 'c']);
    expect(ids(shownProperties(ALL, moved))).toEqual(['d', 'a', 'c']);
    expect(withColumnAt(start, ALL, 'a', 99).order).toEqual([
      'c',
      'b',
      'd',
      'a',
    ]);
    expect(withColumnAt(start, ALL, 'a', 0)).toBe(start);
    expect(withColumnAt(start, ALL, 'b', 0)).toBe(start);
  });

  it('hides and shows a column, never the title', () => {
    const hidden = withHidden(settings(), 'b', true);
    expect(hidden.hidden).toEqual(['b']);
    expect(withHidden(hidden, 'b', false).hidden).toEqual([]);
    expect(withHidden(hidden, 'b', true).hidden).toEqual(['b']);
    expect(withHidden(hidden, 'title', true)).toBe(hidden);
  });

  it('keeps widths within bounds, and drops one back to the usual', () => {
    expect(withWidth(settings(), 'a', 20.4).widths).toEqual({ a: 80 });
    expect(withWidth(settings(), 'a', 5000).widths).toEqual({ a: 1000 });
    const wide = withWidth(settings(), 'a', 240.6);
    expect(wide.widths).toEqual({ a: 241 });
    expect(withWidth(wide, 'a', undefined).widths).toEqual({});
  });
});

describe('a view’s filter in words', () => {
  it('reads each condition as its chip says it', () => {
    expect(
      conditionText(ALL, {
        property: 'b',
        operator: 'greater_than',
        value: 30,
      }),
    ).toBe('Minutes is more than 30');
    expect(
      conditionText(ALL, { property: 'a', operator: 'is', value: 'c1' }),
    ).toBe('Stage is Done');
    expect(
      conditionText(ALL, {
        property: 'c',
        operator: 'is_within',
        value: 'past_week',
      }),
    ).toBe('Served is within the past week');
    expect(
      conditionText(ALL, {
        property: 'title',
        operator: 'contains',
        value: 'soup',
      }),
    ).toBe('Title contains “soup”');
    expect(conditionText(ALL, { property: 'd', operator: 'is_empty' })).toBe(
      'Notes is empty',
    );
    expect(conditionText(ALL, { property: 'x', operator: 'is_empty' })).toBe(
      'A deleted property',
    );
    expect(
      itemText(ALL, {
        join: 'or',
        conditions: [
          { property: 'd', operator: 'is_empty' },
          { property: 'b', operator: 'is', value: 1 },
        ],
      }),
    ).toBe('Notes is empty or 1 more');
  });

  it('starts a condition on a property, keeping what still fits', () => {
    expect(conditionOn(A)).toEqual({
      property: 'a',
      operator: 'is',
      value: 'c1',
    });
    expect(conditionOn(C)).toEqual({
      property: 'c',
      operator: 'is',
      value: 'today',
    });
    expect(conditionOn(B, 'contains')).toEqual({
      property: 'b',
      operator: 'is',
    });
    expect(conditionOn(D, 'contains', 'x')).toEqual({
      property: 'd',
      operator: 'contains',
      value: 'x',
    });
    const day = {
      property: 'c',
      operator: 'before' as const,
      value: '2026-12-01',
    };
    expect(withOperator(C, day, 'after').value).toBe('2026-12-01');
    expect(withOperator(C, day, 'is_within').value).toBe('past_week');
    expect(withOperator(C, day, 'is_empty')).toEqual({
      property: 'c',
      operator: 'is_empty',
    });
  });
});

describe('a view’s sorts', () => {
  const sorts = [
    { property: 'a', direction: 'ascending' as const },
    { property: 'b', direction: 'descending' as const },
  ];
  it('moves a sort up or down, not past the ends', () => {
    expect(movedSort(sorts, 1, -1)).toEqual([sorts[1], sorts[0]]);
    expect(movedSort(sorts, 0, -1)).toEqual(sorts);
    expect(movedSort(sorts, 1, 1)).toEqual(sorts);
    expect(sortText(ALL, sorts[1]!)).toBe('Minutes, descending');
    expect(sortText(ALL, { property: 'x', direction: 'ascending' })).toBe(
      undefined,
    );
  });
});

describe('the rows a view shows', () => {
  const rows = [
    row('1', 'Soup', { b: 25 }),
    row('2', 'Stew', { b: 90 }),
    row('3', 'Salad', { b: 10 }),
  ];
  const over20 = settings({
    filter: {
      join: 'and',
      items: [{ property: 'b', operator: 'greater_than', value: 20 }],
    },
    sorts: [{ property: 'b', direction: 'descending' }],
  });
  const shown = (pinned: string[] = [], search = '') =>
    ids(
      shownRows({
        properties: ALL,
        rows,
        settings: over20,
        search,
        pinned: new Set(pinned),
      }),
    );

  it('filters, sorts and searches as the engine does', () => {
    expect(shown()).toEqual(['2', '1']);
    expect(shown([], 'so')).toEqual(['1']);
    expect(
      ids(
        shownRows({
          properties: ALL,
          rows,
          settings: settings(),
          search: '',
          pinned: new Set(),
        }),
      ),
    ).toEqual(['1', '2', '3']);
  });

  it('keeps rows just worked on in sight, in their sorted place', () => {
    expect(shown(['3'])).toEqual(['2', '1', '3']);
    expect(shown(['3'], 'stew')).toEqual(['2', '3']);
  });
});
