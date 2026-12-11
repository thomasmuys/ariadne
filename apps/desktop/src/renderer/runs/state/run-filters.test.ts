import { describe, expect, it } from 'vitest';
import {
  NO_RUN_FILTERS,
  readRunQuery,
  RUN_FILTERS_KEY,
  toRunFilter,
  whenStart,
} from './run-filters.ts';

const GAME = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const stored = (value: string | null) => ({
  getItem: (key: string) => (key === RUN_FILTERS_KEY ? value : null),
});

describe('run filters', () => {
  it('reads nothing, broken JSON or the wrong shape as no filters', () => {
    for (const value of [null, '{', '[]', '"x"'])
      expect(readRunQuery(stored(value))).toEqual({
        filters: NO_RUN_FILTERS,
        words: '',
      });
  });

  it('starts When at the start of today, 7 or 30 days back', () => {
    const now = new Date(2026, 11, 11, 0, 0, 30);
    expect(whenStart('today', now)).toEqual(new Date(2026, 11, 11));
    expect(whenStart('week', now)).toEqual(new Date(2026, 11, 5));
    expect(whenStart('month', new Date(2026, 11, 11, 23, 59))).toEqual(
      new Date(2026, 10, 12),
    );
  });

  it('lets the sidebar’s project win over the filter’s', () => {
    const filters = { ...NO_RUN_FILTERS, project: OTHER, state: 'done' };
    const now = new Date();
    expect(toRunFilter(filters, { now, selectedProject: GAME })).toEqual({
      projectId: GAME,
      state: 'done',
    });
    expect(toRunFilter(filters, { now, selectedProject: undefined })).toEqual({
      projectId: OTHER,
      state: 'done',
    });
    expect(
      toRunFilter(
        { ...NO_RUN_FILTERS, project: 'none' },
        { now, selectedProject: undefined },
      ),
    ).toEqual({ projectId: null });
  });
});
