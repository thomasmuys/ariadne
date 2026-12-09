import type { Page } from '@ariadne/contracts';

export interface TreeNode {
  page: Page;
  children: TreeNode[];
}

/** Builds the nested tree from the flat page list, siblings in position order. */
export function buildTree(pages: readonly Page[]): TreeNode[] {
  const nodes = new Map(
    pages.map((page) => [page.id, { page, children: [] as TreeNode[] }]),
  );
  const roots: TreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.page.parentId
      ? nodes.get(node.page.parentId)
      : undefined;
    (parent ? parent.children : roots).push(node);
  }
  const sort = (list: TreeNode[]) => {
    list.sort((a, b) => a.page.position - b.page.position);
    list.forEach((node) => sort(node.children));
  };
  sort(roots);
  return roots;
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
    .filter((p) => p.parentId === target.parentId && p.id !== draggedId)
    .sort((a, b) => a.position - b.position);
  const at = siblings.findIndex((p) => p.id === target.id);
  return { parentId: target.parentId, index: zone === 'before' ? at : at + 1 };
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
    .filter((p) => p.parentId === page.parentId)
    .sort((a, b) => a.position - b.position);
  const at = siblings.findIndex((p) => p.id === id);
  switch (direction) {
    case 'up':
      return at > 0 ? { parentId: page.parentId, index: at - 1 } : undefined;
    case 'down':
      return at < siblings.length - 1
        ? { parentId: page.parentId, index: at + 1 }
        : undefined;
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
        .filter((p) => p.parentId === parent.parentId)
        .sort((a, b) => a.position - b.position);
      return {
        parentId: parent.parentId,
        index: parentSiblings.findIndex((p) => p.id === parent.id) + 1,
      };
    }
  }
}
