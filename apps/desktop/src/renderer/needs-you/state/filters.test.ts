import { describe, expect, it } from 'vitest';
import { failed, permission, PROJECT, review } from '../test-items.ts';
import { filterItems, NO_FILTERS, readFilters } from './filters.ts';

const stored = (value: string) => ({ getItem: () => value });

describe('Needs you filters', () => {
  it('reads each kept filter on its own, dropping one this build does not know', () => {
    expect(
      readFilters(
        stored(
          JSON.stringify({
            project: PROJECT,
            kind: 'question',
            agent: 'codex',
          }),
        ),
      ),
    ).toEqual({ project: PROJECT, kind: 'any', agent: 'codex' });
    expect(readFilters(stored('not json'))).toEqual(NO_FILTERS);
    expect(readFilters({ getItem: () => null })).toEqual(NO_FILTERS);
  });

  it('keeps items of a project, of none, of a kind and of an agent', () => {
    const items = [permission(), review(), failed()];
    const keys = (filters: Partial<typeof NO_FILTERS>) =>
      filterItems(items, { ...NO_FILTERS, ...filters }).map((item) => item.key);
    expect(keys({})).toEqual(items.map((item) => item.key));
    expect(keys({ project: PROJECT })).toEqual([permission().key]);
    expect(keys({ project: 'none' })).toEqual([review().key, failed().key]);
    expect(keys({ kind: 'failed' })).toEqual([failed().key]);
    expect(keys({ agent: 'codex' })).toEqual([review().key]);
    expect(keys({ agent: 'claude', project: 'none' })).toEqual([failed().key]);
  });
});
