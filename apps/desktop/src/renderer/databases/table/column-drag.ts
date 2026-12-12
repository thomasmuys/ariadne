import { TITLE_FIELD } from '@ariadne/contracts';
import { columnWidth } from '../views/view-columns.ts';

/*
 * Dragging a table's columns with the pointer (#997): a heading's right
 * edge drags its width (a double click puts the usual width back), and a
 * property's heading drags it to another place, an accent bar marking
 * where it lands. The keyboard does the same from the column's menu and
 * Ctrl+K.
 */

export interface ColumnDragOptions {
  head: HTMLElement;
  /** Column ids in the order shown, the title first. */
  columns(): readonly string[];
  resize(id: string, width: number | undefined): void;
  /** Shows column `id` at `width` while it is dragged; undefined ends it. */
  preview(id: string, width: number | undefined): void;
  /** Moves property column `id` to place `to` among the properties. */
  move(id: string, to: number): void;
  /** Lets go of the window once it aborts (the table gone). */
  signal: AbortSignal;
}

const TYPE = 'application/x-ariadne-column';

/** The heading cell an event is over, with its column id. */
function headingOf(target: EventTarget | null) {
  if (!(target instanceof Element)) return undefined;
  const th = target.closest<HTMLElement>('th[data-column]');
  const id = th?.dataset.column;
  return th && id ? { th, id } : undefined;
}

/** Where a drop at `x` over `th` lands: before or after it. */
const sideOf = (th: HTMLElement, x: number): 'before' | 'after' => {
  const box = th.getBoundingClientRect();
  return x < box.left + box.width / 2 ? 'before' : 'after';
};

function followResize({ head, resize, preview }: ColumnDragOptions): void {
  head.addEventListener('pointerdown', (event) => {
    const handle = event.target;
    if (!(handle instanceof HTMLElement) || !handle.matches('.db-resize')) {
      return;
    }
    const at = headingOf(handle);
    if (!at || event.button !== 0) return;
    event.preventDefault();
    const start = event.clientX;
    // The cell's own width, without the heading's padding.
    const style = getComputedStyle(at.th);
    const padding =
      parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const from = at.th.getBoundingClientRect().width - (padding || 0);
    let width = from;
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('dragging');
    const moved = (e: PointerEvent) => {
      width = columnWidth(from + e.clientX - start);
      preview(at.id, width);
    };
    let ended = false;
    const done = () => {
      if (ended) return;
      ended = true;
      handle.removeEventListener('pointermove', moved);
      handle.classList.remove('dragging');
      preview(at.id, undefined);
      if (Math.round(width) !== Math.round(from)) resize(at.id, width);
    };
    handle.addEventListener('pointermove', moved);
    handle.addEventListener('pointerup', done, { once: true });
    handle.addEventListener('pointercancel', done, { once: true });
    // A heading redrawn mid-drag loses the pointer without a pointerup.
    handle.addEventListener('lostpointercapture', done, { once: true });
  });
  head.addEventListener('dblclick', (event) => {
    const handle = event.target;
    if (!(handle instanceof HTMLElement) || !handle.matches('.db-resize')) {
      return;
    }
    const at = headingOf(handle);
    if (at) resize(at.id, undefined);
  });
}

function followMove({ head, columns, move, signal }: ColumnDragOptions): void {
  let dragging: string | undefined;
  const clear = () => {
    for (const th of head.querySelectorAll<HTMLElement>('th[data-drop]')) {
      delete th.dataset.drop;
    }
  };
  const end = () => {
    dragging = undefined;
    clear();
  };
  head.addEventListener('dragstart', (event) => {
    const at = headingOf(event.target);
    if (!at || at.id === TITLE_FIELD || !event.dataTransfer) return;
    dragging = at.id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(TYPE, at.id);
  });
  head.addEventListener('dragover', (event) => {
    const at = headingOf(event.target);
    if (!dragging || !at) return;
    event.preventDefault();
    clear();
    // Nothing lands before the title.
    at.th.dataset.drop =
      at.id === TITLE_FIELD ? 'after' : sideOf(at.th, event.clientX);
  });
  head.addEventListener('drop', (event) => {
    const at = headingOf(event.target);
    const id = dragging;
    end();
    if (!at || !id) return;
    event.preventDefault();
    const properties = columns().filter((c) => c !== TITLE_FIELD);
    const side = at.id === TITLE_FIELD ? 'after' : sideOf(at.th, event.clientX);
    const over = at.id === TITLE_FIELD ? -1 : properties.indexOf(at.id);
    const from = properties.indexOf(id);
    let to = side === 'before' ? over : over + 1;
    // Taking it out first shifts the places after it.
    if (from < to) to -= 1;
    if (to !== from) move(id, Math.max(0, to));
  });
  // A lost dragend (the heading redrew) must not leave a mark behind.
  document.addEventListener('dragend', end, { signal });
  head.addEventListener('dragleave', (event) => {
    const to = event.relatedTarget;
    if (!(to instanceof Node) || !head.contains(to)) clear();
  });
}

/** Follows resizes and moves on `options.head`'s headings. */
export function createColumnDrag(options: ColumnDragOptions): void {
  followResize(options);
  followMove(options);
}
