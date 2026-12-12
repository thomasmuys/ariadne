import { describe, expect, it } from 'vitest';
import { failed, permission, review } from '../test-items.ts';
import {
  itemKeys,
  itemLine,
  listRows,
  nextAfter,
  rowWords,
  stepFrom,
  waitedFor,
  waitingNow,
} from './rows.ts';

const NOW = new Date('2026-12-12T09:00:00.000Z');

describe('listRows', () => {
  it('puts each group that holds items under its heading, most urgent first', () => {
    const rows = listRows([failed(), review(), permission()]);
    expect(rows.map((row) => row.key)).toEqual([
      'group:questions',
      permission().key,
      'group:plans',
      review().key,
      'group:problems',
      failed().key,
    ]);
    expect(rows[0]).toMatchObject({ type: 'group', count: 1 });
    expect(itemKeys(rows)).toEqual([
      permission().key,
      review().key,
      failed().key,
    ]);
  });

  it('keeps the host’s order inside a group', () => {
    const second = permission({ key: 'permission:b', title: 'Second' });
    const rows = listRows([second, permission()]);
    expect(itemKeys(rows)).toEqual(['permission:b', permission().key]);
    expect(rows[0]).toMatchObject({ count: 2 });
  });

  it('has no rows with nothing waiting', () => {
    expect(listRows([])).toEqual([]);
  });
});

describe('waitingNow', () => {
  it('leaves out what is snoozed until later, not what woke up', () => {
    const later = review({ snoozedUntil: '2026-12-12T18:00:00.000Z' });
    const woke = failed({ snoozedUntil: '2026-12-12T08:00:00.000Z' });
    expect(waitingNow([later, woke, permission()], NOW)).toEqual([
      woke,
      permission(),
    ]);
  });
});

describe('nextAfter', () => {
  it('takes the one after the item that left, else the one before', () => {
    expect(nextAfter(['a', 'b', 'c'], 'b', ['a', 'c'])).toBe('c');
    expect(nextAfter(['a', 'b', 'c'], 'c', ['a', 'b'])).toBe('b');
    // The next one left too (answered in another window): the one after it.
    expect(nextAfter(['a', 'b', 'c', 'd'], 'b', ['a', 'd'])).toBe('d');
    expect(nextAfter(['a'], 'a', [])).toBeUndefined();
  });
});

describe('stepFrom', () => {
  it('moves one item and stops at the ends', () => {
    expect(stepFrom(['a', 'b'], 'a', 1)).toBe('b');
    expect(stepFrom(['a', 'b'], 'b', 1)).toBe('b');
    expect(stepFrom(['a', 'b'], 'a', -1)).toBe('a');
    expect(stepFrom(['a', 'b'], undefined, 1)).toBe('a');
    expect(stepFrom(['a', 'b'], undefined, -1)).toBe('b');
    expect(stepFrom([], undefined, 1)).toBeUndefined();
  });
});

describe('words', () => {
  it('says how long an item has waited, short', () => {
    expect(waitedFor('2026-12-12T08:59:30.000Z', NOW)).toBe('now');
    expect(waitedFor('2026-12-12T08:36:00.000Z', NOW)).toBe('24 min');
    expect(waitedFor('2026-12-12T06:00:00.000Z', NOW)).toBe('3 h');
    expect(waitedFor('2026-12-10T09:00:00.000Z', NOW)).toBe('2 d');
  });

  it('says what each kind is about in one line', () => {
    expect(itemLine(permission())).toBe('Bash: adb logcat -c');
    expect(itemLine(review())).toBe('Branch ariadne/pause-menu');
    expect(itemLine(review({ branch: null }))).toBe('Work to review');
    expect(itemLine(failed())).toBe('Claude Code is not signed in.');
  });

  it('reads a row out whole for screen readers', () => {
    expect(rowWords(permission(), 'Lantern Keeper', NOW)).toBe(
      'Unread, Permission, Fix the lantern flicker, Bash: adb logcat -c, in Lantern Keeper, waiting 24 minutes',
    );
    expect(rowWords(review(), undefined, NOW)).toBe(
      'Review ready, Add a pause menu, Branch ariadne/pause-menu, waiting 3 hours',
    );
  });
});
