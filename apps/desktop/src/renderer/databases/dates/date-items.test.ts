import type { DatabaseRow, Property } from '@ariadne/contracts';
import { DEFAULT_VIEW_SETTINGS } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { changedDate, datedItems, dateProperty } from './date-items.ts';

/* A database's rows as dated items (#910), and what moving one stores. */

const served: Property = {
  id: '10000000-0000-4000-8000-000000000004',
  databaseId: 'db',
  name: 'Served',
  type: 'date',
  options: {},
};
const created: Property = {
  ...served,
  id: 'c',
  name: 'Created',
  type: 'createdTime',
};
const notes: Property = { ...served, id: 'n', name: 'Notes', type: 'text' };

const row = (values: DatabaseRow['values'], title = 'Soup'): DatabaseRow => ({
  id: 'soup',
  title,
  values,
  createdAt: '2026-12-11T12:00:00.000Z',
  updatedAt: '2026-12-11T12:00:00.000Z',
  createdBy: 'user',
  editedBy: 'user',
});

describe('dateProperty', () => {
  it('takes the view’s date, else the first date, else none', () => {
    const settings = { ...DEFAULT_VIEW_SETTINGS, dateBy: created.id };
    expect(dateProperty(settings, [notes, served, created])).toBe(created);
    expect(dateProperty(DEFAULT_VIEW_SETTINGS, [notes, created, served])).toBe(
      served,
    );
    expect(dateProperty(DEFAULT_VIEW_SETTINGS, [notes])).toBeUndefined();
    // A view's pick that can't place rows falls back too.
    const odd = { ...DEFAULT_VIEW_SETTINGS, dateBy: notes.id };
    expect(dateProperty(odd, [notes, served])).toBe(served);
  });
});

describe('datedItems', () => {
  it('gives each row its days, Untitled for no title', () => {
    const rows = [
      row({ [served.id]: { start: '2026-12-14', end: '2026-12-16' } }),
      { ...row({}, ''), id: 'stew' },
    ];
    expect(
      datedItems(rows, served, (id) => (id === 'soup' ? '🍲' : '')),
    ).toEqual([
      {
        id: 'soup',
        title: 'Soup',
        icon: '🍲',
        start: '2026-12-14',
        end: '2026-12-16',
      },
      { id: 'stew', title: 'Untitled', icon: '', start: null, end: null },
    ]);
  });
});

describe('changedDate', () => {
  const soup = row({ [served.id]: { start: '2026-12-14', end: '2026-12-16' } });

  it('moves a range whole and says so', () => {
    expect(
      changedDate(soup, served, { kind: 'move', day: '2026-12-21' }),
    ).toEqual({
      value: { start: '2026-12-21', end: '2026-12-23' },
      words: expect.stringMatching(/^Moved “Soup” to .*21.* to .*23.*\.$/),
    });
  });

  it('moves one end and says which', () => {
    const longer = changedDate(soup, served, {
      kind: 'resize',
      edge: 'end',
      day: '2026-12-18',
    });
    expect(longer?.value).toEqual({ start: '2026-12-14', end: '2026-12-18' });
    expect(longer?.words).toMatch(/^“Soup” now ends .*18.*\.$/);
  });

  it('takes the date off, and changes nothing that stays the same', () => {
    expect(changedDate(soup, served, { kind: 'clear' })).toEqual({
      value: null,
      words: '“Soup” has no Served now.',
    });
    expect(changedDate(row({}), served, { kind: 'clear' })).toBeUndefined();
    expect(
      changedDate(soup, served, { kind: 'move', day: '2026-12-14' }),
    ).toBeUndefined();
  });
});
