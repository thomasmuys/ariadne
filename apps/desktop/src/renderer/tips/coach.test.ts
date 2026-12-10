import { describe, expect, it } from 'vitest';
import {
  EMPTY_STATE,
  markShown,
  readState,
  recordAction,
  tipStatus,
  tipToShow,
  type TipState,
} from './coach.ts';
import type { Tip } from './registry.ts';

const tip = (
  id: string,
  action: Tip['when']['action'],
  count: number,
): Tip => ({
  id,
  when: { action, count },
  learnedBy: `key:${id}`,
  text: id,
  guide: { page: 'use/pages' },
});
const TIPS = [tip('a', 'page-created', 2), tip('b', 'page-created', 1)];
const DAY = 24 * 60 * 60 * 1000;

function after(...actions: Tip['when']['action'][]): TipState {
  return actions.reduce(
    (state, action) => recordAction(state, action, TIPS).state,
    EMPTY_STATE,
  );
}

describe('the tips coach', () => {
  it('offers the first tip in order whose action happened often enough', () => {
    expect(tipToShow(EMPTY_STATE, TIPS, 0)).toBeUndefined();
    expect(tipToShow(after('page-created'), TIPS, 0)?.id).toBe('b');
    expect(tipToShow(after('page-created', 'page-created'), TIPS, 0)?.id).toBe(
      'a',
    );
  });

  it('shows each tip once, and at most one a day, or a week when asked for less', () => {
    const ready = after('page-created', 'page-created');
    const shown = markShown(ready, TIPS[0]!, 1000);
    expect(tipStatus(shown, TIPS[0]!)).toBe('seen');
    expect(tipToShow(shown, TIPS, 1000 + DAY - 1)).toBeUndefined();
    expect(tipToShow(shown, TIPS, 1000 + DAY)?.id).toBe('b');
    const less = { ...shown, frequency: 'less' as const };
    expect(tipToShow(less, TIPS, 1000 + 2 * DAY)).toBeUndefined();
    expect(tipToShow(less, TIPS, 1000 + 7 * DAY)?.id).toBe('b');
    expect(tipToShow({ ...ready, frequency: 'off' }, TIPS, 0)).toBeUndefined();
  });

  it('never offers a tip the user already follows, even before it showed', () => {
    const { state, learned } = recordAction(
      after('page-created'),
      'key:b',
      TIPS,
    );
    expect(learned.map((t) => t.id)).toEqual(['b']);
    expect(tipStatus(state, TIPS[1]!)).toBe('learned');
    expect(tipToShow(state, TIPS, 0)).toBeUndefined();
    // Learning it again reports nothing new.
    expect(recordAction(state, 'key:b', TIPS).learned).toEqual([]);
  });

  it('reads saved state defensively', () => {
    expect(readState('nonsense')).toEqual(EMPTY_STATE);
    expect(
      readState({
        frequency: 'sometimes',
        counts: { 'page-created': 3, bad: 'x', inf: Infinity },
        learned: ['a', 4],
        seen: 'b',
        lastShown: 'yesterday',
      }),
    ).toEqual({
      frequency: 'normal',
      counts: { 'page-created': 3 },
      learned: ['a'],
      seen: [],
    });
  });
});
