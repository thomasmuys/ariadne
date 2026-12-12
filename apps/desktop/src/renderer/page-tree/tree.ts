import type { Page, Project } from '@ariadne/contracts';
import { outsideArchived } from '../archived-projects.ts';

export interface TreeNode {
  page: Page;
  children: TreeNode[];
  /** A database's rows (its subpages), which the tree never lists. */
  rows: number;
}

/**
 * True when `a` and `b` are ordered among each other: children of the same
 * page, or top-level pages of the same project.
 */
function areSiblings(a: Page, b: Page): boolean {
  return (
    a.parentId === b.parentId &&
    (a.parentId !== null || a.projectId === b.projectId)
  );
}

/**
 * The pages a sidebar listing `project` lists: every page but those of
 * `archived` projects when it is undefined (all projects), otherwise that
 * project's pages.
 */
export function pagesOf(
  pages: readonly Page[],
  project: string | undefined,
  archived: readonly Pick<Project, 'id'>[] = [],
): Page[] {
  return project === undefined
    ? [...outsideArchived(pages, archived)]
    : pages.filter((page) => page.projectId === project);
}

/**
 * Builds the nested tree from the flat page list, siblings in position
 * order. Top-level pages of different projects come in `projectOrder`
 * (project ids), then those in no project. A database is one node that
 * counts its rows: a database of 5,000 rows draws one tree row, not 5,001.
 */
export function buildTree(
  pages: readonly Page[],
  projectOrder: readonly string[] = [],
): TreeNode[] {
  const nodes = new Map(
    pages.map((page) => [
      page.id,
      { page, children: [] as TreeNode[], rows: 0 },
    ]),
  );
  const roots: TreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.page.parentId
      ? nodes.get(node.page.parentId)
      : undefined;
    // A database's row templates (#914) are no rows, and show inside it.
    if (parent?.page.isDatabase) parent.rows += node.page.isTemplate ? 0 : 1;
    else (parent ? parent.children : roots).push(node);
  }
  const rank = (projectId: string | null) => {
    const at = projectId === null ? -1 : projectOrder.indexOf(projectId);
    return at < 0 ? projectOrder.length : at;
  };
  const sort = (list: TreeNode[]) => {
    list.sort(
      (a, b) =>
        rank(a.page.projectId) - rank(b.page.projectId) ||
        a.page.position - b.page.position,
    );
    list.forEach((node) => sort(node.children));
  };
  sort(roots);
  return roots;
}

/** A page as one row of the tree drawn flat, as the sidebar draws it. */
export interface TreeRow {
  page: Page;
  /** 1 for a top-level page. */
  level: number;
  /** Its place among its siblings, from 1, and how many siblings there are. */
  position: number;
  siblings: number;
  hasChildren: boolean;
  /** A database's rows, or 0. */
  rows: number;
}

/** The tree's rows from top to bottom, each page after its parent. */
export function treeRows(roots: readonly TreeNode[]): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (nodes: readonly TreeNode[], level: number) => {
    nodes.forEach((node, at) => {
      rows.push({
        page: node.page,
        level,
        position: at + 1,
        siblings: nodes.length,
        hasChildren: node.children.length > 0,
        rows: node.rows,
      });
      walk(node.children, level + 1);
    });
  };
  walk(roots, 1);
  return rows;
}

/**
 * The row that shows page `id`: its own, or for a database's row (just
 * moved into one) its nearest ancestor's.
 */
export function rowShowing(
  rows: readonly TreeRow[],
  pages: readonly Page[],
  id: string | undefined,
): string | undefined {
  const shown = new Set(rows.map((row) => row.page.id));
  const byId = new Map(pages.map((page) => [page.id, page]));
  const seen = new Set<string>();
  for (let at = id; at !== undefined && !seen.has(at);) {
    if (shown.has(at)) return at;
    seen.add(at);
    at = byId.get(at)?.parentId ?? undefined;
  }
  return undefined;
}

/** Where a dragged page lands relative to the page it is dropped on. */
export type DropZone = 'before' | 'inside' | 'after';

/** Picks the zone from the pointer's height within the row (0 = top, 1 = bottom). */
export function dropZone(fraction: number): DropZone {
  if (fraction < 0.25) return 'before';
  if (fraction > 0.75) return 'after';
  return 'inside';
}

export interface MoveTarget {
  parentId: string | null;
  index: number;
  /** At the top level, the project whose pages it joins. */
  projectId?: string | null;
}

/** Where a page goes at `index` among `sibling`'s siblings. */
function besides(sibling: Page, index: number): MoveTarget {
  return sibling.parentId === null
    ? { parentId: null, index, projectId: sibling.projectId }
    : { parentId: sibling.parentId, index };
}

/**
 * Turns "drop `dragged` on `target` in `zone`" into the parent and index for
 * `pages.move`, or undefined if the drop makes no sense (onto itself or into
 * its own subtree).
 */
export function moveTarget(
  pages: readonly Page[],
  draggedId: string,
  targetId: string,
  zone: DropZone,
): MoveTarget | undefined {
  if (draggedId === targetId) return undefined;
  const byId = new Map(pages.map((page) => [page.id, page]));
  const target = byId.get(targetId);
  if (!target || !byId.has(draggedId)) return undefined;
  for (let at: Page | undefined = target; at;) {
    if (at.id === draggedId) return undefined;
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }

  if (zone === 'inside') {
    const count = pages.filter(
      (p) => p.parentId === target.id && p.id !== draggedId,
    ).length;
    return { parentId: target.id, index: count };
  }
  // Index among the target's siblings once the dragged page is taken out.
  const siblings = pages
    .filter((p) => areSiblings(p, target) && p.id !== draggedId)
    .sort((a, b) => a.position - b.position);
  const at = siblings.findIndex((p) => p.id === target.id);
  return besides(target, zone === 'before' ? at : at + 1);
}

/**
 * Keyboard moves: up and down among siblings, right to nest under the
 * previous sibling, left to move out to just after the parent.
 */
export function keyboardMove(
  pages: readonly Page[],
  id: string,
  direction: 'up' | 'down' | 'in' | 'out',
): MoveTarget | undefined {
  const page = pages.find((p) => p.id === id);
  if (!page) return undefined;
  const siblings = pages
    .filter((p) => areSiblings(p, page))
    .sort((a, b) => a.position - b.position);
  const at = siblings.findIndex((p) => p.id === id);
  switch (direction) {
    case 'up':
      return at > 0 ? besides(page, at - 1) : undefined;
    case 'down':
      return at < siblings.length - 1 ? besides(page, at + 1) : undefined;
    case 'in': {
      const previous = siblings[at - 1];
      if (!previous) return undefined;
      const count = pages.filter((p) => p.parentId === previous.id).length;
      return { parentId: previous.id, index: count };
    }
    case 'out': {
      const parent = pages.find((p) => p.id === page.parentId);
      if (!parent) return undefined;
      const parentSiblings = pages
        .filter((p) => areSiblings(p, parent))
        .sort((a, b) => a.position - b.position);
      return besides(
        parent,
        parentSiblings.findIndex((p) => p.id === parent.id) + 1,
      );
    }
  }
}

/**
 * The row that takes focus once `id` and the pages `deleted` with it are
 * gone: the next one left below, else the nearest above.
 */
export function nextFocus(
  rows: readonly TreeRow[],
  id: string,
  deleted: readonly string[],
): string | undefined {
  const ids = rows.map((row) => row.page.id);
  const at = ids.indexOf(id);
  return ids
    .slice(at + 1)
    .concat(ids.slice(0, Math.max(at, 0)).reverse())
    .find((other) => !deleted.includes(other));
}
