import type { ClickKeys } from '../../task-selection/task-selection.ts';
import { el } from '../../dom.ts';

/*
 * How rows of a database's table are picked with the pointer (#998): each
 * row's box, and a click on a cell with Ctrl or Shift, as tasks are picked.
 */

export type { ClickKeys };

/** A row's box, or the heading's: out of the arrows' way, named for readers. */
export function selectBox(label: string): HTMLInputElement {
  const box = el('input', { type: 'checkbox', className: 'db-select-box' });
  box.tabIndex = -1;
  box.setAttribute('aria-label', label);
  return box;
}

/** Whether a click picks rows: with Ctrl (Cmd on macOS) or Shift. */
export const picks = (event: MouseEvent) =>
  event.ctrlKey || event.metaKey || event.shiftKey;

/**
 * How a click picks: Ctrl toggles one row, Shift adds a range; a plain
 * click on a box (`box`) toggles its row.
 */
export const keysOf = (event: MouseEvent, box: boolean): ClickKeys => ({
  toggle: event.ctrlKey || event.metaKey || (box && !event.shiftKey),
  range: event.shiftKey && !event.ctrlKey && !event.metaKey,
});

/** The row whose box an event came from, if it did. */
export function boxOfEvent(event: Event): string | undefined {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return undefined;
  if (!target.classList.contains('db-select-box')) return undefined;
  return target.closest('tr')?.dataset.id;
}
