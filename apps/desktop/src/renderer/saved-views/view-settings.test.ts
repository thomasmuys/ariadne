import type { SavedViewSettings } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { NO_FILTERS } from '../tasks/task-fields.ts';
import { DEFAULT_TABLE } from '../tasks/task-table.ts';
import {
  readSettings,
  sameSettings,
  settingsOf,
  storedShownViews,
} from './view-settings.ts';

describe('saved view settings', () => {
  it('reads saved settings the way stored ones are read', () => {
    const saved: SavedViewSettings = {
      layout: 'calendar',
      filters: { ...NO_FILTERS, sort: 'nonsense', field: 'not a filter' },
      table: { order: ['title', 'gone'], hidden: ['key'] },
    };
    const read = readSettings(saved);
    expect(read.layout).toBe('calendar');
    expect(read.filters).toEqual(NO_FILTERS);
    // Unknown columns go, missing ones come back, the key always shows.
    expect(read.table.order.slice(0, 3)).toEqual(['key', 'title', 'status']);
    expect(read.table.order).not.toContain('gone');
    expect(read.table.order).toHaveLength(DEFAULT_TABLE.order.length);
    expect(read.table.hidden).toEqual(['created']);
  });

  it('keeps the grouping and empty groups, and reads views saved before them', () => {
    const grouped = readSettings({
      layout: 'list',
      filters: { ...NO_FILTERS, listGroup: 'priority', emptyGroups: false },
      table: DEFAULT_TABLE,
    });
    expect(settingsOf(grouped).filters).toMatchObject({
      listGroup: 'priority',
      emptyGroups: false,
    });
    // A view saved before #820 groups by status and shows empty groups.
    const read = readSettings({
      layout: 'list',
      filters: {
        priority: 'any',
        due: 'any',
        label: 'any',
        epic: 'any',
        sprint: 'any',
        field: 'any',
        sort: 'manual',
        group: 'none',
      },
      table: DEFAULT_TABLE,
    });
    expect(read.filters).toMatchObject({
      listGroup: 'status',
      emptyGroups: true,
    });
    expect(sameSettings(read, grouped)).toBe(false);
  });

  it('compares settings whatever order their fields were set in', () => {
    const a = readSettings({
      layout: 'board',
      filters: { ...NO_FILTERS },
      table: DEFAULT_TABLE,
    });
    // The same filters, set in reverse order.
    const b = {
      ...a,
      filters: Object.fromEntries(
        Object.entries(a.filters).reverse(),
      ) as typeof a.filters,
    };
    expect(sameSettings(a, b)).toBe(true);
    expect(sameSettings(a, { ...a, layout: 'list' })).toBe(false);
    expect(settingsOf(a)).toEqual(settingsOf(b));
  });

  it('reads which view each project showed, ignoring anything else', () => {
    const storage = (value: string | null) => ({ getItem: () => value });
    expect(storedShownViews(storage(null))).toEqual(new Map());
    expect(storedShownViews(storage('nonsense'))).toEqual(new Map());
    expect(
      storedShownViews(storage(JSON.stringify({ '*': 'v1', p: 3 }))),
    ).toEqual(new Map([['*', 'v1']]));
    expect(
      storedShownViews({
        getItem: (key) => {
          throw new Error(`no storage for ${key}`);
        },
      }),
    ).toEqual(new Map());
  });
});
