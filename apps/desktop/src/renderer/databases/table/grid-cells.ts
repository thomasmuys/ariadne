import type { Column } from './table-cells.ts';

/* Finding a table grid's cells in its rows (table-grid.ts). */

/** A cell's place: its row's id and its column's id. */
export interface CellRef {
  row: string;
  column: string;
}

/** The cell button of `column` in row `tr`, if drawn. */
export const cellIn = (tr: HTMLElement, column: string) =>
  tr.querySelector<HTMLButtonElement>(
    `.db-cell[data-column="${CSS.escape(column)}"], .db-cell[data-run~="${CSS.escape(column)}"]`,
  ) ?? undefined;

/**
 * Column `index`, or the first one past it (going the way of `step`) that
 * `cell` doesn't stand for: a blank run is one cell to move over.
 */
export function pastRun(
  cell: HTMLElement,
  columns: readonly Column[],
  index: number,
  step: number,
): number {
  const tr = cell.closest('tr');
  const way = Math.sign(step);
  let at = index;
  for (
    let column = columns[at];
    way !== 0 && tr && column && cellIn(tr, column.id) === cell;
    column = columns[at]
  ) {
    at += way;
  }
  return at;
}

/** The cell an event came from, with its row and column. */
export function cellOfEvent(
  event: Event,
): (CellRef & { cell: HTMLElement }) | undefined {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return undefined;
  const cell = target.closest<HTMLElement>('.db-cell');
  const row = cell?.closest('tr')?.dataset.id;
  const column = cell?.dataset.column;
  return cell && row && column ? { cell, row, column } : undefined;
}
