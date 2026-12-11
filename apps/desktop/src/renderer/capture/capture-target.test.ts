import { describe, expect, it } from 'vitest';
import {
  captureTarget,
  pickWords,
  rememberedTarget,
  rememberTarget,
  targetText,
  TARGET_KEY,
} from './capture-target.ts';

function memory() {
  const stored = new Map<string, string>();
  return {
    stored,
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
}

describe('pickWords', () => {
  it('reads the words after a > at the start or after a space', () => {
    expect(pickWords('>Plan', 5)).toEqual({ start: 0, query: 'Plan' });
    expect(pickWords('Ship it >launch pl', 18)).toEqual({
      start: 8,
      query: 'launch pl',
    });
    expect(pickWords('Ship it >', 9)).toEqual({ start: 8, query: '' });
  });

  it('leaves comparisons, arrows and finished sentences alone', () => {
    expect(pickWords('5 > 3', 5)).toBeUndefined();
    expect(pickWords('a->b', 4)).toBeUndefined();
    expect(pickWords('>Plan. Then more', 16)).toBeUndefined();
    expect(pickWords(`>${'x'.repeat(101)}`, 102)).toBeUndefined();
  });

  it('only reads up to the caret', () => {
    expect(pickWords('>Plan and more', 3)).toEqual({ start: 0, query: 'Pl' });
    expect(pickWords('no arrow here', 5)).toBeUndefined();
  });
});

describe('remembered targets', () => {
  it('keeps a page or project and forgets it for the Inbox', () => {
    const storage = memory();
    rememberTarget(storage, { kind: 'page', id: 'p1', name: 'Plan' });
    expect(rememberedTarget(storage)).toEqual({
      kind: 'page',
      id: 'p1',
      name: 'Plan',
    });
    rememberTarget(storage, undefined);
    expect(storage.stored.has(TARGET_KEY)).toBe(false);
  });

  it('ignores anything else in storage', () => {
    const storage = memory();
    for (const value of ['{', '[]', '{"kind":"task","id":"1","name":"x"}']) {
      storage.setItem(TARGET_KEY, value);
      expect(rememberedTarget(storage)).toBeUndefined();
    }
  });
});

describe('targets in words and for the host', () => {
  it('names each place', () => {
    expect(targetText(undefined)).toBe('Inbox');
    expect(targetText({ kind: 'page', id: 'p', name: ' ' })).toBe('“Untitled”');
    expect(targetText({ kind: 'project', id: 'g', name: 'Game' })).toBe(
      'Game’s Inbox',
    );
    expect(captureTarget({ kind: 'project', id: 'g', name: 'Game' })).toEqual({
      kind: 'project',
      projectId: 'g',
    });
  });
});
