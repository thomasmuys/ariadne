// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  filterChoices,
  filterValue,
  isFiltered,
  parseFilter,
  withFilter,
} from './usage-filters.ts';

const GAME = '00000000-0000-4000-8000-00000000000a';

describe('usage filters', () => {
  it('reads a kept filter, and none from anything else', () => {
    expect(
      parseFilter(JSON.stringify({ project: GAME, tool: 'codex' })),
    ).toEqual({
      project: GAME,
      tool: 'codex',
    });
    expect(parseFilter(JSON.stringify({ project: null }))).toEqual({
      project: null,
    });
    expect(parseFilter('{"tool":"nope"}')).toEqual({});
    expect(parseFilter('not json')).toEqual({});
    expect(parseFilter(null)).toEqual({});
  });

  it('turns picker values into a filter and back', () => {
    const inGame = withFilter({}, 'project', GAME);
    expect(inGame).toEqual({ project: GAME });
    expect(filterValue(inGame, 'project')).toBe(GAME);
    const outside = withFilter(inGame, 'project', 'none');
    expect(outside).toEqual({ project: null });
    expect(filterValue(outside, 'project')).toBe('none');
    expect(withFilter(outside, 'project', 'all')).toEqual({});
    expect(filterValue({}, 'tool')).toBe('all');
    // A value no filter takes leaves that filter off.
    expect(withFilter({ tool: 'codex' }, 'tool', 'unknown')).toEqual({});
    expect(isFiltered({})).toBe(false);
    expect(isFiltered({ account: null })).toBe(true);
  });

  it('offers all first, then what spent', () => {
    const choices = {
      tools: ['codex' as const],
      projects: [
        { id: GAME, name: 'Game' },
        { id: null, name: 'No project' },
      ],
      accounts: [],
    };
    expect(filterChoices(choices, 'tool')).toEqual([
      { value: 'all', text: 'All tools' },
      { value: 'codex', text: 'Codex' },
    ]);
    expect(filterChoices(choices, 'project').map((each) => each.value)).toEqual(
      ['all', GAME, 'none'],
    );
  });
});
