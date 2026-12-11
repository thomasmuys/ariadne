import { dropZone, moveTarget } from '../tree.ts';
import type { PageActions, TreeContext } from './context.ts';

/**
 * Lets `row` (the page `id`) be dragged, and take drops before, inside or
 * after it; the row shows where a drop would land in `data-drop`.
 */
export function wireDrag(
  ctx: TreeContext,
  row: HTMLElement,
  id: string,
  { movePage }: Pick<PageActions, 'movePage'>,
): void {
  const { shell } = ctx;
  row.addEventListener('dragstart', (event) => {
    ctx.dragged = id;
    event.dataTransfer?.setData('text/plain', id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  });
  row.addEventListener('dragend', () => {
    ctx.dragged = undefined;
    clearDropMarks(ctx.tree);
  });
  row.addEventListener('dragover', (event) => {
    if (!ctx.dragged) return;
    const zone = zoneOf(event, row);
    if (!moveTarget(shell.pages, ctx.dragged, id, zone)) return;
    event.preventDefault();
    clearDropMarks(ctx.tree);
    row.dataset.drop = zone;
  });
  row.addEventListener('dragleave', () => delete row.dataset.drop);
  row.addEventListener('drop', (event) => {
    event.preventDefault();
    const source = ctx.dragged;
    clearDropMarks(ctx.tree);
    if (!source) return;
    const target = moveTarget(shell.pages, source, id, zoneOf(event, row));
    if (target) shell.run(movePage(source, target));
  });
}

function zoneOf(event: DragEvent, row: HTMLElement) {
  const box = row.getBoundingClientRect();
  return dropZone((event.clientY - box.top) / box.height);
}

function clearDropMarks(tree: HTMLElement): void {
  for (const row of tree.querySelectorAll<HTMLElement>('[data-drop]')) {
    delete row.dataset.drop;
  }
}
