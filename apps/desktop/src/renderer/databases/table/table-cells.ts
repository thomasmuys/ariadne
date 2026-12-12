import {
  isSetByAriadne,
  TITLE_FIELD,
  type DatabaseRow,
  type Property,
} from '@ariadne/contracts';
import { valueOf } from '@ariadne/database';
import { el } from '../../dom.ts';
import { prependIcon } from '../../page-icons/icon-label.ts';
import { linkStamp } from '../link-names.ts';
import { cellOf } from '../property-display.ts';
import { markRole } from '../property-line.ts';

/*
 * One cell of a database's table (#996): the row's title, or its value for
 * a property drawn as the property block draws it. A cell is filled in
 * place, so a value changed elsewhere never takes the focus off it.
 */

/** A column: the row's title, or a property. */
export type Column = { id: typeof TITLE_FIELD } | Property;

export const isTitle = (column: Column): column is { id: 'title' } =>
  column.id === TITLE_FIELD;

export interface CellLook {
  row: DatabaseRow;
  icon: string;
  connected: boolean;
  /** The row hasn't this property (a task of another project, #1172). */
  absent?: boolean | undefined;
  /** Marks after the title: a task's Blocked or Repeats (#1172). */
  marks?: readonly HTMLElement[] | undefined;
}

/** What tells marks apart: their words. */
const marksKey = (marks: readonly HTMLElement[] = []) =>
  marks.map((mark) => mark.title || mark.textContent).join('\n');

/** What tells a cell's look apart: redraw it only when this changes. */
export function cellKey(
  column: Column,
  { row, icon, connected, absent, marks }: CellLook,
) {
  if (isTitle(column)) return `${icon}\n${row.title}\n${marksKey(marks)}`;
  if (absent) return 'absent';
  const value = valueOf(row, column);
  return `${connected}\n${JSON.stringify(value)}\n${linkStamp(column, value)}`;
}

const TITLE_HINT =
  'Enter opens the row, Space opens it beside the table, F2 renames it';

/** Fills a title cell: the row's icon and title, Untitled when empty. */
function fillTitle(cell: HTMLButtonElement, look: CellLook): void {
  const words = look.row.title || 'Untitled';
  cell.replaceChildren(
    el('span', { className: 'db-title-text', textContent: words }),
  );
  prependIcon(cell, look.icon);
  const marks = look.marks ?? [];
  cell.append(...marks);
  cell.dataset.empty = String(!look.row.title);
  cell.title = TITLE_HINT;
  const said = marks.map((mark) => mark.title).filter(Boolean);
  cell.setAttribute('aria-label', [words, ...said].join(', '));
}

/** Fills the cell of a property the row hasn't: blank, and says why. */
function fillAbsent(cell: HTMLButtonElement, property: Property): void {
  cell.replaceChildren();
  cell.dataset.empty = 'true';
  cell.dataset.absent = 'true';
  cell.title = `${property.name} belongs to another project.`;
  cell.setAttribute('aria-label', `${property.name}: not in this project`);
  cell.setAttribute('aria-disabled', 'true');
}

/**
 * A row's columns in runs: each column alone, except that columns next to
 * each other the row hasn't (another project's properties, #1172) share
 * one blank cell, so a table of many projects draws few cells a row.
 */
export function columnRuns(
  columns: readonly Column[],
  absent: (column: Column) => boolean,
): Column[][] {
  const runs: Column[][] = [];
  let run: Column[] | undefined;
  for (const column of columns) {
    if (!absent(column)) {
      run = undefined;
      runs.push([column]);
    } else if (run) run.push(column);
    else runs.push((run = [column]));
  }
  return runs;
}

/** Marks `cell` as the blank cell of several columns the row hasn't. */
export function markRun(cell: HTMLButtonElement, run: readonly Column[]): void {
  if (run.length < 2) return;
  cell.dataset.run = run.map((c) => c.id).join(' ');
  cell.title = `${run.length} properties of another project.`;
  cell.setAttribute(
    'aria-label',
    `${run.map((c) => (isTitle(c) ? 'Title' : c.name)).join(', ')}: not in this project`,
  );
}

/** Fills a property's cell with its value, as the property block does. */
function fillValue(
  cell: HTMLButtonElement,
  property: Property,
  { row, connected }: CellLook,
): void {
  delete cell.dataset.absent;
  const value = valueOf(row, property);
  const { nodes, words } = cellOf(property, value);
  cell.replaceChildren(...nodes);
  cell.dataset.empty = String(words === 'Empty');
  for (const name of [
    'role',
    'aria-checked',
    'aria-haspopup',
    'aria-expanded',
  ]) {
    cell.removeAttribute(name);
  }
  cell.removeAttribute('aria-disabled');
  delete cell.dataset.offline;
  cell.removeAttribute('title');
  cell.setAttribute('aria-label', `${property.name}: ${words}`);
  markRole(cell, property, value === true);
  // aria-disabled, not disabled: a host restart must not drop the focus.
  if (!connected && !isSetByAriadne(property.type)) {
    cell.setAttribute('aria-disabled', 'true');
    cell.dataset.offline = 'true';
  }
}

/** Fills `cell` for `column` of the row `look` describes. */
export function fillCell(
  cell: HTMLButtonElement,
  column: Column,
  look: CellLook,
): void {
  cell.dataset.look = cellKey(column, look);
  if (isTitle(column)) fillTitle(cell, look);
  else if (look.absent) fillAbsent(cell, column);
  else fillValue(cell, column, look);
}

/** A new cell button for `column`, filled in. */
export function makeCell(column: Column, look: CellLook): HTMLButtonElement {
  const cell = el('button', {
    type: 'button',
    className: isTitle(column) ? 'db-cell db-title' : 'db-cell property-value',
  });
  cell.tabIndex = -1;
  cell.dataset.column = column.id;
  fillCell(cell, column, look);
  return cell;
}
