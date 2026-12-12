import type { Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildTree,
  dropZone,
  keyboardMove,
  moveTarget,
  nextFocus,
  pagesOf,
  rowShowing,
  treeRows,
} from './tree.ts';

let n = 0;
function page(id: string, parentId: string | null, position: number): Page {
  n += 1;
  return {
    id,
    parentId,
    position,
    title: id,
    isTemplate: false,
    isDatabase: false,
    icon: '',
    projectId: null,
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
  it('lays the tree out as rows, each page after its parent', () => {
    expect(
      treeRows(buildTree(pages)).map((row) => [
        row.page.id,
        row.level,
        row.position,
        row.siblings,
        row.hasChildren,
      ]),
    ).toEqual([
      ['A', 1, 1, 3, true],
      ['A1', 2, 1, 2, false],
      ['A2', 2, 2, 2, false],
      ['B', 1, 2, 3, false],
      ['C', 1, 3, 3, false],
    ]);
  });

  it('shows a database as one node that counts its rows', () => {
    const recipes = { ...page('R', null, 3), isDatabase: true };
    const withRows = [
      ...pages,
      recipes,
      page('R1', 'R', 0),
      page('R2', 'R', 1),
      // A row's own subpages stay out of the tree too.
      page('R1a', 'R1', 0),
      // A row template is no row (#914).
      { ...page('RT', 'R', 2), isTemplate: true },
    ];
    const rows = treeRows(buildTree(withRows));
    expect(rows.map((row) => row.page.id)).toEqual([
      'A',
      'A1',
      'A2',
      'B',
      'C',
      'R',
    ]);
    expect(rows.at(-1)).toMatchObject({ hasChildren: false, rows: 2 });
    expect(rows[0]?.rows).toBe(0);
  });

  it('finds the row that shows a page, a database row by its database', () => {
    const withRows = [...pages, { ...page('R', null, 3), isDatabase: true }];
    withRows.push(page('R1', 'R', 0));
    const rows = treeRows(buildTree(withRows));
    expect(rowShowing(rows, withRows, 'A1')).toBe('A1');
    expect(rowShowing(rows, withRows, 'R1')).toBe('R');
    expect(rowShowing(rows, withRows, 'gone')).toBeUndefined();
  });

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
      projectId: null,
    });
    expect(moveTarget(pages, 'A', 'C', 'after')).toEqual({
      parentId: null,
      index: 2,
      projectId: null,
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
      projectId: null,
    });
    expect(keyboardMove(pages, 'A', 'up')).toBeUndefined();
    expect(keyboardMove(pages, 'B', 'in')).toEqual({ parentId: 'A', index: 2 });
    expect(keyboardMove(pages, 'A1', 'out')).toEqual({
      parentId: null,
      index: 1,
      projectId: null,
    });
    expect(keyboardMove(pages, 'C', 'down')).toBeUndefined();
  });

  describe('with projects', () => {
    const inProject = (p: Page, projectId: string | null): Page => ({
      ...p,
      projectId,
    });
    // Game: G1(G1a), G2. Loose: L1. Other: O1.
    const mixed = [
      inProject(page('L1', null, 0), null),
      inProject(page('G2', null, 1), 'game'),
      inProject(page('O1', null, 0), 'other'),
      inProject(page('G1', null, 0), 'game'),
      inProject(page('G1a', 'G1', 0), 'game'),
    ];

    it('lists top-level pages by project order, then those in none', () => {
      expect(buildTree(mixed, ['other', 'game']).map((t) => t.page.id)).toEqual(
        ['O1', 'G1', 'G2', 'L1'],
      );
    });

    it('shows only the chosen project’s pages', () => {
      expect(pagesOf(mixed, 'game').map((p) => p.id)).toEqual([
        'G2',
        'G1',
        'G1a',
      ]);
      expect(pagesOf(mixed, undefined)).toHaveLength(5);
    });

    it('orders top-level pages only among those of the same project', () => {
      expect(moveTarget(mixed, 'L1', 'G2', 'before')).toEqual({
        parentId: null,
        index: 1,
        projectId: 'game',
      });
      expect(moveTarget(mixed, 'G2', 'O1', 'after')).toEqual({
        parentId: null,
        index: 1,
        projectId: 'other',
      });
      expect(moveTarget(mixed, 'O1', 'G1', 'inside')).toEqual({
        parentId: 'G1',
        index: 1,
      });
      expect(keyboardMove(mixed, 'G2', 'up')).toEqual({
        parentId: null,
        index: 0,
        projectId: 'game',
      });
      // First of its project, though another project's page is above.
      expect(keyboardMove(mixed, 'G1', 'up')).toBeUndefined();
      expect(keyboardMove(mixed, 'G1a', 'out')).toEqual({
        parentId: null,
        index: 1,
        projectId: 'game',
      });
    });
  });
});

describe('nextFocus', () => {
  const rows = treeRows(buildTree(pages));

  it('moves to the next row left once a page and its subpages are gone', () => {
    expect(nextFocus(rows, 'A', ['A', 'A1', 'A2'])).toBe('B');
  });

  it('moves to the nearest row above when nothing is left below', () => {
    expect(nextFocus(rows, 'C', ['C'])).toBe('B');
    expect(nextFocus(rows, 'A', ['A', 'A1', 'A2', 'B', 'C'])).toBeUndefined();
  });
});
