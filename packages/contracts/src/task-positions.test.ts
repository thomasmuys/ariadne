import { describe, expect, it } from 'vitest';
import { placeAt, POSITION_STEP, positionBetween } from './task-positions.ts';

const STEP = POSITION_STEP;

describe('positionBetween', () => {
  it('leaves room at either end and splits the room between two', () => {
    expect(positionBetween(undefined, undefined)).toBe(0);
    expect(positionBetween(undefined, 0)).toBe(-STEP);
    expect(positionBetween(5, undefined)).toBe(5 + STEP);
    expect(positionBetween(0, 1024)).toBe(512);
    expect(positionBetween(0, 3)).toBe(1);
  });

  it('has no answer when the neighbours sit next to each other', () => {
    expect(positionBetween(1, 2)).toBeUndefined();
    expect(positionBetween(2, 2)).toBeUndefined();
  });

  it('spreads out again long before positions lose precision', () => {
    expect(positionBetween(undefined, -(2 ** 50))).toBeUndefined();
    expect(positionBetween(2 ** 50, undefined)).toBeUndefined();
  });
});

describe('placeAt', () => {
  const column = (...positions: number[]) =>
    positions.map((position, at) => ({ id: `t${String(at)}`, position }));

  /** Moves `count` tasks one by one to indexes 0, 1, 2… of `others`. */
  function insertInOrder(
    others: { id: string; position: number }[],
    count: number,
  ) {
    let tasks = [...others];
    let written = 0;
    for (let at = 0; at < count; at += 1) {
      const { position, shifted } = placeAt(tasks, at);
      written += 1 + shifted.size;
      tasks = tasks.map((task) => ({
        ...task,
        position: shifted.get(task.id) ?? task.position,
      }));
      tasks.splice(at, 0, { id: `new${String(at)}`, position });
      const positions = tasks.map((task) => task.position);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
      expect(new Set(positions).size).toBe(positions.length);
    }
    return { tasks, written };
  }

  it('moves no other task while there is room', () => {
    expect(placeAt(column(0, STEP, 2 * STEP), 0)).toEqual({
      position: -STEP,
      shifted: new Map(),
    });
    expect(placeAt(column(0, 1024), 1).position).toBe(512);
    expect(placeAt(column(0, STEP), 99).position).toBe(2 * STEP);
    expect(placeAt([], 3).position).toBe(0);
  });

  it('spreads out only the tasks near a full spot', () => {
    // Room everywhere but between the tasks at 499 and 500.
    const old = column(
      ...Array.from(
        { length: 1000 },
        (_, at) => at * STEP + (at === 500 ? 1 - STEP : 0),
      ),
    );
    const { position, shifted } = placeAt(old, 500);
    expect(shifted.size).toBeLessThanOrEqual(2);
    const after = old.map((t) => shifted.get(t.id) ?? t.position);
    expect(after[499]).toBeLessThan(position);
    expect(position).toBeLessThan(after[500]!);
    expect(after).toEqual([...after].sort((a, b) => a - b));
  });

  it('keeps the order with tasks put in one by one at the same spot', () => {
    const existing = column(
      ...Array.from({ length: 3000 }, (_, at) => at * STEP),
    );
    const { written } = insertInOrder(existing, 200);
    // About one row a move, not the column every few moves.
    expect(written).toBeLessThan(200 * 3);
  });

  it('spreads the whole column once the window reaches both ends', () => {
    const { position, shifted } = placeAt(column(0, 1, 2), 1);
    expect([...shifted.values(), position].sort((a, b) => a - b)).toHaveLength(
      3,
    );
    expect(position).toBeGreaterThan(shifted.get('t0') ?? 0);
    expect(position).toBeLessThan(shifted.get('t1')!);
  });
});
