import type { Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { buildTree, dropZone, keyboardMove, moveTarget } from './page-tree.ts';

let n = 0;
function page(id: string, parentId: string | null, position: number): Page {
  n += 1;
  return {
    id,
    parentId,
    position,
    title: id,
    isTemplate: false,
    updatedAt: new Date(n).toISOString(),
  };
}

// A(A1, A2), B, C
const pages = [
  page('B', null, 1),
  page('A', null, 0),
  page('A2', 'A', 1),
  page('A1', 'A', 0),
  page('C', null, 2),
];

describe('page tree', () => {
  it('nests and orders pages', () => {
    const tree = buildTree(pages);
    expect(tree.map((t) => t.page.id)).toEqual(['A', 'B', 'C']);
    expect(tree[0]?.children.map((t) => t.page.id)).toEqual(['A1', 'A2']);
  });

  it('maps pointer height to a drop zone', () => {
    expect(dropZone(0.1)).toBe('before');
    expect(dropZone(0.5)).toBe('inside');
    expect(dropZone(0.9)).toBe('after');
  });

  it('computes drop targets', () => {
    expect(moveTarget(pages, 'C', 'A', 'before')).toEqual({
      parentId: null,
      index: 0,
    });
    expect(moveTarget(pages, 'A', 'C', 'after')).toEqual({
      parentId: null,
      index: 2,
    });
    expect(moveTarget(pages, 'C', 'A', 'inside')).toEqual({
      parentId: 'A',
      index: 2,
    });
    expect(moveTarget(pages, 'B', 'A2', 'before')).toEqual({
      parentId: 'A',
      index: 1,
    });
  });

  it('refuses drops onto itself or its own subtree', () => {
    expect(moveTarget(pages, 'A', 'A', 'inside')).toBeUndefined();
    expect(moveTarget(pages, 'A', 'A1', 'after')).toBeUndefined();
  });

  it('moves with the keyboard', () => {
    expect(keyboardMove(pages, 'B', 'up')).toEqual({
      parentId: null,
      index: 0,
    });
    expect(keyboardMove(pages, 'A', 'up')).toBeUndefined();
    expect(keyboardMove(pages, 'B', 'in')).toEqual({ parentId: 'A', index: 2 });
    expect(keyboardMove(pages, 'A1', 'out')).toEqual({
      parentId: null,
      index: 1,
    });
    expect(keyboardMove(pages, 'C', 'down')).toBeUndefined();
  });
});
