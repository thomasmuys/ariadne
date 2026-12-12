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
}

/** What tells a cell's look apart: redraw it only when this changes. */
export function cellKey(column: Column, { row, icon, connected }: CellLook) {
  if (isTitle(column)) return `${icon}\n${row.title}`;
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
  cell.dataset.empty = String(!look.row.title);
  cell.title = TITLE_HINT;
  cell.setAttribute('aria-label', words);
}

/** Fills a property's cell with its value, as the property block does. */
function fillValue(
  cell: HTMLButtonElement,
  property: Property,
  { row, connected }: CellLook,
): void {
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
