import { sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChangeWatch, type ChangeBatch, type WatchFolder } from './watcher.ts';

/** A stand-in for the system's watch: the test says what changed. */
function standIn() {
  const open = new Set<string>();
  let change: (name: string | undefined) => void = () => {};
  let fail: (error: Error) => void = () => {};
  const watch: WatchFolder = ({ folder, onChange, onError }) => {
    open.add(folder);
    change = onChange;
    fail = onError;
    return { close: () => open.delete(folder) };
  };
  return {
    watch,
    open,
    change: (...names: (string | undefined)[]) => {
      for (const name of names) change(name);
    },
    fail: (error: Error) => fail(error),
  };
}

let batches: ChangeBatch[];
let system: ReturnType<typeof standIn>;
let changes: ChangeWatch;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  batches = [];
  system = standIn();
  changes = new ChangeWatch({
    watch: system.watch,
    quietMs: 300,
    maxWaitMs: 2000,
    ignored: (within) => within === 'Library' || within.startsWith('Library/'),
    onBatch: (batch) => batches.push(batch),
  });
  changes.start('/work');
});

afterEach(() => {
  changes.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ChangeWatch', () => {
  it('hands a burst of changes over as one batch once they stop', () => {
    system.change(
      `Assets${sep}Director.cs`,
      `Assets${sep}Director.cs`,
      'notes.md',
    );
    vi.advanceTimersByTime(299);
    system.change('notes.md');
    vi.advanceTimersByTime(299);
    expect(batches).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(batches).toEqual([
      { paths: ['Assets/Director.cs', 'notes.md'], whole: false },
    ]);
  });

  it('hands changes over within the longest wait while they keep coming', () => {
    for (let i = 0; i < 20; i++) {
      system.change(`file-${i % 3}.txt`);
      vi.advanceTimersByTime(200);
    }
    expect(batches.length).toBe(2);
    expect(batches[0]!.paths.sort()).toEqual([
      'file-0.txt',
      'file-1.txt',
      'file-2.txt',
    ]);
  });

  it('drops changes inside version-control and ignored folders', () => {
    system.change(
      `.git${sep}index`,
      `Library${sep}cache.bin`,
      'Library',
      `Games${sep}.git${sep}HEAD`,
    );
    vi.advanceTimersByTime(5000);
    expect(batches).toEqual([]);
  });

  it('asks for a whole check when a burst is too large or unnamed', () => {
    for (let i = 0; i < 1500; i++) system.change(`gen/file-${i}.txt`);
    vi.advanceTimersByTime(300);
    system.change(undefined);
    vi.advanceTimersByTime(300);
    expect(batches).toEqual([
      { paths: [], whole: true },
      { paths: [], whole: true },
    ]);
  });

  it('stops watching after an error and asks for a whole check', () => {
    system.fail(new Error('EPERM'));
    expect(changes.watching).toBe(false);
    expect(system.open.size).toBe(0);
    vi.advanceTimersByTime(300);
    expect(batches).toEqual([{ paths: [], whole: true }]);
    // A later start watches again.
    expect(changes.start('/work')).toBe(true);
    expect(changes.watching).toBe(true);
  });

  it('closes its watch and forgets changes not handed over', () => {
    system.change('notes.md');
    changes.close();
    vi.advanceTimersByTime(5000);
    expect(batches).toEqual([]);
    expect(system.open.size).toBe(0);
    expect(changes.watching).toBe(false);
  });

  it('says so when the watch cannot start', () => {
    const failing = new ChangeWatch({
      watch: () => {
        throw new Error('ENOSPC');
      },
      quietMs: 300,
      maxWaitMs: 2000,
      ignored: () => false,
      onBatch: () => {},
    });
    expect(failing.start('/work')).toBe(false);
    expect(failing.watching).toBe(false);
  });
});
