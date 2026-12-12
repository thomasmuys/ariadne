import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TABLE,
  savedTable,
  storedTable,
  TABLE_KEY,
  tableSettingsFrom,
} from './table-settings.ts';
import { TASK_COLUMNS } from './task-columns.ts';

const FIELD = '00000000-0000-4000-b000-000000000001';

describe('task table settings', () => {
  it('start with every built-in column, the rarely used ones hidden', () => {
    expect(tableSettingsFrom(null)).toEqual(DEFAULT_TABLE);
    expect(DEFAULT_TABLE.order).toEqual([...TASK_COLUMNS]);
    expect(DEFAULT_TABLE.hidden).toEqual(['sprint', 'created', 'updated']);
  });

  it('read settings saved before the shared table as they meant', () => {
    const read = tableSettingsFrom({
      order: ['key', 'title', 'status', `field:${FIELD}`, 'parent', 'gone'],
      hidden: ['created', 'title'],
      sort: { column: 'due', direction: 'desc' },
    });
    // The title is no column: it always comes first. Parent became Epic.
    expect(read.order.slice(0, 4)).toEqual(['key', 'status', FIELD, 'epic']);
    // Unknown ids are kept: a property may not be loaded yet.
    expect(read.order).toContain('gone');
    // Columns added since come after, hidden when hidden by default.
    expect(read.order).toEqual(expect.arrayContaining([...TASK_COLUMNS]));
    expect(read.hidden).toEqual(['created', 'sprint', 'updated']);
    expect(read.sorts).toEqual([{ property: 'due', direction: 'descending' }]);
  });

  it('drop widths, totals and sorts they cannot read', () => {
    const read = tableSettingsFrom({
      order: [],
      hidden: [],
      widths: { due: 120, [`field:${FIELD}`]: 300, key: 5, title: 200 },
      wrap: 'yes',
      calculations: { due: 'min', key: 'nonsense' },
      sorts: [
        { property: 'status', direction: 'ascending' },
        { property: 'key', direction: 'sideways' },
      ],
    });
    expect(read.widths).toEqual({ due: 120, [FIELD]: 300 });
    expect(read.wrap).toBe(false);
    expect(read.calculations).toEqual({ due: 'min' });
    expect(read.sorts).toEqual([
      { property: 'status', direction: 'ascending' },
    ]);
  });

  it('come back from storage the way they went in', () => {
    const settings = {
      ...structuredClone(DEFAULT_TABLE),
      widths: { due: 140 },
      wrap: true,
      calculations: { status: 'count' as const },
      sorts: [{ property: 'priority', direction: 'descending' as const }],
    };
    const stored = new Map([[TABLE_KEY, JSON.stringify(savedTable(settings))]]);
    expect(storedTable({ getItem: (key) => stored.get(key) ?? null })).toEqual(
      settings,
    );
    expect(storedTable({ getItem: () => '{not json' })).toEqual(DEFAULT_TABLE);
  });
});
