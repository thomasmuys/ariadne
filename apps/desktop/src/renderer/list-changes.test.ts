import type { ListChange } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addsRows,
  followList,
  ChangeBuffer,
  withRows,
} from './list-changes.ts';

interface Row {
  id: string;
  title: string;
}

const row = (id: string, title = id): Row => ({ id, title });

const change = (
  version: number,
  changed: Row[] = [],
  removed: string[] = [],
  trash = false,
): ListChange<Row> => ({ version, rows: { changed, removed }, trash });

describe('ChangeBuffer', () => {
  it('merges the changes heard since the last take, the latest row winning', () => {
    const changes = new ChangeBuffer<Row>();
    expect(changes.take()).toBeUndefined();
    changes.add(change(4, [row('a', 'A1'), row('b')]));
    changes.add(change(5, [row('a', 'A2')], ['b']));
    changes.add(change(6, [row('c')], [], true));
    expect(changes.take()).toEqual({
      reload: false,
      rows: { changed: [row('a', 'A2'), row('c')], removed: ['b'] },
      trash: true,
    });
    expect(changes.take()).toBeUndefined();
  });

  it('brings back a row removed earlier in the same burst', () => {
    const changes = new ChangeBuffer<Row>();
    changes.add(change(1, [], ['a']));
    changes.add(change(2, [row('a')]));
    expect(changes.take()).toMatchObject({
      rows: { changed: [row('a')], removed: [] },
    });
  });

  it('asks for the whole list after a change without rows', () => {
    const changes = new ChangeBuffer<Row>();
    changes.add(change(1, [row('a')]));
    changes.add({ version: 2, trash: false });
    expect(changes.take()).toEqual({ reload: true, trash: true });
    // Once taken, the next change applies again.
    changes.add(change(3, [row('b')]));
    expect(changes.take()).toMatchObject({ reload: false });
  });

  it('asks for the whole list after a missed version, or a host restart', () => {
    const changes = new ChangeBuffer<Row>();
    changes.add(change(1, [row('a')]));
    changes.add(change(3, [row('b')]));
    expect(changes.take()).toMatchObject({ reload: true });
    changes.add(change(1, [row('c')]));
    expect(changes.take()).toMatchObject({ reload: true });
    changes.add(change(2, [row('d')]));
    expect(changes.take()).toMatchObject({ reload: false });
  });
});

describe('withRows', () => {
  it('replaces changed rows in place, adds new ones and drops removed ones', () => {
    const list = [row('a'), row('b'), row('c')];
    expect(
      withRows(list, { changed: [row('b', 'B'), row('d')], removed: ['a'] }),
    ).toEqual([row('b', 'B'), row('c'), row('d')]);
    expect(list).toHaveLength(3);
  });

  it('tells rows that are new to the list', () => {
    const list = [row('a')];
    expect(addsRows(list, { changed: [row('a', 'A')], removed: [] })).toBe(
      false,
    );
    expect(addsRows(list, { changed: [row('b')], removed: [] })).toBe(true);
  });
});

describe('followList', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('applies a burst once, timed from its first change', () => {
    const applied: unknown[] = [];
    const follow = followList<Row>((taken) => applied.push(taken));
    follow.add(change(1, [row('a')]));
    vi.advanceTimersByTime(60);
    follow.add(change(2, [row('b')]));
    vi.advanceTimersByTime(40);
    // A steady stream still shows as it goes.
    expect(applied).toEqual([
      {
        reload: false,
        rows: { changed: [row('a'), row('b')], removed: [] },
        trash: false,
      },
    ]);
    follow.add(change(3, [row('c')]));
    vi.advanceTimersByTime(100);
    expect(applied).toHaveLength(2);
  });

  it("waits while the view's own change is on its way", () => {
    const applied: unknown[] = [];
    let busy = true;
    const follow = followList<Row>((taken) => applied.push(taken), {
      busy: () => busy,
    });
    follow.add(change(1, [row('a')]));
    vi.advanceTimersByTime(300);
    expect(applied).toEqual([]);
    busy = false;
    vi.advanceTimersByTime(100);
    expect(applied).toHaveLength(1);
  });

  it('puts rows heard during a whole load on top of its answer', async () => {
    const follow = followList<Row>(() => undefined, {
      order: (a, b) => a.id.localeCompare(b.id),
    });
    let answer: (rows: Row[]) => void = () => undefined;
    const loaded = follow.load(
      () => new Promise<Row[]>((resolve) => (answer = resolve)),
    );
    // Sent after the answer was made, heard before it arrived.
    follow.add(change(7, [row('a', 'A2'), row('c')], ['b']));
    answer([row('a', 'A1'), row('b'), row('d')]);
    expect(await loaded).toEqual([row('a', 'A2'), row('c'), row('d')]);
    // A later load starts clean.
    expect(await follow.load(() => Promise.resolve([row('x')]))).toEqual([
      row('x'),
    ]);
  });
});
