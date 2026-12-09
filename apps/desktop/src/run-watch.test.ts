import { describe, expect, it } from 'vitest';
import { MAX_WATCHED_RUNS, RunWatch } from './run-watch.ts';

describe('RunWatch', () => {
  it('unions what windows show and sends events only to those windows', () => {
    const watch = new RunWatch<string>();
    expect(watch.set('main', ['b', 'a'])).toBe(true);
    expect(watch.set('second', ['a'])).toBe(false);
    expect(watch.ids()).toEqual(['a', 'b']);
    expect(watch.targets('a')).toEqual(['main', 'second']);
    expect(watch.targets('b')).toEqual(['main']);
    expect(watch.targets('c')).toEqual([]);
    expect(watch.remove('main')).toBe(true);
    expect(watch.ids()).toEqual(['a']);
    expect(watch.remove('second')).toBe(true);
    expect(watch.ids()).toEqual([]);
  });

  it('caps the runs it asks the host for', () => {
    const watch = new RunWatch<string>();
    const ids = Array.from({ length: MAX_WATCHED_RUNS + 5 }, (_, i) =>
      String(i).padStart(4, '0'),
    );
    watch.set('main', ids);
    expect(watch.ids()).toHaveLength(MAX_WATCHED_RUNS);
  });
});
