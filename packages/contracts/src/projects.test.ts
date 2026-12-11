import { describe, expect, it } from 'vitest';
import { moveAmongActive } from './projects.ts';

const row = (id: string, archived = false) => ({
  id,
  archivedAt: archived ? '2026-12-11T10:00:00.000Z' : null,
});
const ids = (rows: { id: string }[] | undefined) => rows?.map((r) => r.id);

describe('moveAmongActive', () => {
  const rows = [row('a'), row('x', true), row('b'), row('c')];

  it('moves among projects in use, archived ones keeping their slots', () => {
    expect(ids(moveAmongActive(rows, 'c', 0))).toEqual(['c', 'x', 'a', 'b']);
    expect(ids(moveAmongActive(rows, 'a', 9))).toEqual(['b', 'x', 'c', 'a']);
    expect(ids(moveAmongActive(rows, 'a', 1))).toEqual(['b', 'x', 'a', 'c']);
  });

  it('changes nothing for a move in place, or an archived or unknown id', () => {
    expect(moveAmongActive(rows, 'b', 1)).toBeUndefined();
    expect(moveAmongActive(rows, 'x', 0)).toBeUndefined();
    expect(moveAmongActive(rows, 'nope', 0)).toBeUndefined();
  });
});
