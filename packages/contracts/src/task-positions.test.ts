import { describe, expect, it } from 'vitest';
import {
  placeAt,
  POSITION_STEP,
  positionBetween,
  spreadPosition,
} from './task-positions.ts';

describe('positionBetween', () => {
  it('leaves room at either end and splits the room between two', () => {
    expect(positionBetween(undefined, undefined)).toBe(0);
    expect(positionBetween(undefined, 0)).toBe(-POSITION_STEP);
    expect(positionBetween(5, undefined)).toBe(5 + POSITION_STEP);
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

  it('moves no other task while there is room', () => {
    expect(placeAt(column(0, 1024, 2048), 0)).toEqual({
      position: -1024,
      shifted: new Map(),
    });
    expect(placeAt(column(0, 1024), 1).position).toBe(512);
    expect(placeAt(column(0, 1024), 99).position).toBe(2048);
    expect(placeAt([], 3).position).toBe(0);
  });

  it('spreads the column out, leaving a place at the index', () => {
    const { position, shifted } = placeAt(column(0, 1, 2), 1);
    expect(position).toBe(spreadPosition(1));
    // The first task already sits where the spread puts it.
    expect([...shifted]).toEqual([
      ['t1', spreadPosition(2)],
      ['t2', spreadPosition(3)],
    ]);
  });
});
