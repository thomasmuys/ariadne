import { dropTarget } from './property-state.ts';

/*
 * Dragging a property by its name to another place in the block (#934).
 * A line shows a mark on the side it would land; the drop moves it among
 * all the properties, folded ones included.
 */

export interface DragContext {
  /** Every property's id, in order. */
  order(): string[];
  move(id: string, to: number): void;
  /** A drag started or ended: the block holds its redraws meanwhile. */
  dragging(on: boolean): void;
}

const lineOf = (target: EventTarget | null) =>
  target instanceof Element
    ? (target.closest<HTMLElement>('[data-line]') ?? undefined)
    : undefined;

/** Follows drags of property names inside `list` until `signal` aborts. */
export function followDrags(
  list: HTMLElement,
  context: DragContext,
  signal: AbortSignal,
): void {
  let dragged: string | undefined;
  let marked: HTMLElement | undefined;

  const mark = (line: HTMLElement | undefined, side?: 'before' | 'after') => {
    if (marked && marked !== line) delete marked.dataset.drop;
    marked = line;
    if (line && side) line.dataset.drop = side;
  };
  const end = () => {
    if (dragged === undefined) return;
    dragged = undefined;
    mark(undefined);
    context.dragging(false);
  };
  const sideOf = (line: HTMLElement, event: DragEvent) => {
    const box = line.getBoundingClientRect();
    return event.clientY > box.top + box.height / 2 ? 'after' : 'before';
  };

  list.addEventListener('dragstart', (event) => {
    const name =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-name]')
        : null;
    const id = name?.dataset.name;
    if (!id || !event.dataTransfer) return;
    dragged = id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', name.textContent);
    context.dragging(true);
  });
  list.addEventListener('dragover', (event) => {
    const line = lineOf(event.target);
    if (dragged === undefined || !line) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    mark(line, sideOf(line, event));
  });
  list.addEventListener('drop', (event) => {
    const line = lineOf(event.target);
    const id = dragged;
    if (id === undefined || !line?.dataset.line) return end();
    event.preventDefault();
    const order = context.order();
    const from = order.indexOf(id);
    const at = order.indexOf(line.dataset.line);
    const after = sideOf(line, event) === 'after';
    end();
    if (from < 0 || at < 0) return;
    const to = dropTarget(from, at, after);
    if (to !== from) context.move(id, to);
  });
  list.addEventListener('dragleave', (event) => {
    if (!list.contains(event.relatedTarget as Node | null)) mark(undefined);
  });
  // The name redraws during a drag, so its own dragend may never come:
  // listen on the document too (docs/lessons.md).
  document.addEventListener('dragend', end, { capture: true, signal });
}
