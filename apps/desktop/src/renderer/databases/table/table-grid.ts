import {
  TITLE_FIELD,
  type Calculation,
  type DatabaseRow,
  type Property,
} from '@ariadne/contracts';
import { fieldOf } from '@ariadne/database';
import { button, el } from '../../dom.ts';
import { iconButton } from '../../icons.ts';
import {
  createVirtualList,
  type VirtualList,
} from '../../virtual-list/virtual-list.ts';
import { rowCount } from '../rows.ts';
import { openChip } from '../link-names.ts';
import type { ColumnCalculations } from './calculations.ts';
import {
  cellKey,
  columnRuns,
  fillCell,
  isTitle,
  makeCell,
  markRun,
  type Column,
} from './table-cells.ts';
import { createColumnDrag } from './column-drag.ts';
import { cellIn, cellOfEvent, pastRun, type CellRef } from './grid-cells.ts';

export type { CellRef } from './grid-cells.ts';

import { columnsKey, heading } from './table-heading.ts';
import { createTableFooter, type TableFooter } from './table-footer.ts';
import { tableKeyAction, type TableKeyAction } from './table-keys.ts';
import {
  boxOfEvent,
  keysOf,
  picks,
  selectBox,
  type ClickKeys,
} from './row-boxes.ts';

/*
 * A database's table (#996): a header band with the title column, one
 * column per property and Add a property; a row per row page, edge to edge
 * on hairlines and drawn through the virtual list; a footer of
 * calculations, and New row. The cells are one tab stop the arrows move.
 */

/** What the grid draws. */
export interface GridModel {
  /** The properties the view shows, in its order. */
  properties: readonly Property[];
  rows: readonly DatabaseRow[];
  /** Each row's icon, by id. */
  icons: ReadonlyMap<string, string>;
  calculations: ColumnCalculations;
  /** Columns' widths the view set, by column id. */
  widths: Readonly<Record<string, number>>;
  /** Whether long text wraps onto more lines. */
  wrap: boolean;
  /** Whether a filter or search keeps rows out, for the empty text. */
  narrowed: boolean;
  connected: boolean;
  loaded: boolean;
  /** The rows selected for a change to all of them (#998). */
  selected: ReadonlySet<string>;
  /**
   * A focus key for a row's title cell, so keys outside the table find the
   * row by it (a task's, #1172).
   */
  focusKey?: ((rowId: string) => string) | undefined;
  /**
   * Whether row `rowId` has property `column`: a task of another project
   * hasn't that one's, and its cell shows blank (#1172).
   */
  has?: ((rowId: string, column: string) => boolean) | undefined;
  /** The view's sorts, by column: each heading says which way it sorts. */
  sorted?: ReadonlyMap<string, 'ascending' | 'descending'> | undefined;
  /** Marks after a row's title, if any (a task's Blocked, #1172). */
  marks?: ((rowId: string) => HTMLElement[]) | undefined;
}

/** What the grid says where it has no rows, and on New row. */
export interface GridWords {
  empty: string;
  narrowed: string;
  newRow: string;
  newRowTitle: string;
}

/** What the grid's cells and buttons ask for. */
export interface GridActions {
  /** A key or click on cell (`rowId`, `column`) asks for `action`. */
  act(rowId: string, column: string, action: TableKeyAction): void;
  /** Opens property `id`'s menu under its heading. */
  headerMenu(id: string): void;
  addProperty(anchor: HTMLElement): void;
  newRow(): void;
  calculate(column: string, calculation: Calculation | undefined): void;
  /** A cell took the keyboard. */
  focused(rowId: string): void;
  /** Column `id` was dragged to `width`, or back to its own (undefined). */
  resize(id: string, width: number | undefined): void;
  /** Column `id` was dragged to place `to` among the properties shown. */
  moveColumn(id: string, to: number): void;
  /** A click on row `rowId`'s box, or with Ctrl or Shift, picks it. */
  select(rowId: string, keys: ClickKeys): void;
  /** The heading's box: every row shown (`on`), or none. */
  selectAll(on: boolean): void;
  /** Whether a change to selected rows can be undone (Ctrl+Z). */
  undoable(): boolean;
}

/** A one-line row of `.db-table` in databases.css, as drawn (#926). */
const ROW_HEIGHT = 40;

const ROW_WORDS: GridWords = {
  empty: 'No rows yet. Choose New row, or drag pages onto it in the sidebar.',
  narrowed: 'No rows match. Change the filters or the search.',
  newRow: 'New row',
  newRowTitle: 'Add a page to this database',
};

export class TableGrid {
  readonly addButton: HTMLButtonElement;
  readonly newRowButton: HTMLButtonElement;
  #actions: GridActions;
  #table = el('table', { className: 'db-table' });
  #caption = el('caption', { className: 'visually-hidden' });
  #head = el('thead');
  #body = el('tbody');
  #wrap = el('div', { className: 'db-table-wrap' }, this.#table);
  #empty = el('p', { className: 'db-empty' });
  #words: GridWords;
  #loading = el('p', { className: 'db-empty', textContent: 'Loading rows…' });
  #view: VirtualList<DatabaseRow>;
  /** The heading's box, which selects every row shown or none. */
  #all = selectBox('Select every row shown');
  #footer: TableFooter;
  #model: GridModel | undefined;
  #columns: Column[] = [];
  #drawnColumns = '';
  #drawnRows = '';
  #roving: CellRef | undefined;
  /** The columns' widths, as rules in a sheet of the grid's own. */
  #sheet = new CSSStyleSheet();
  #rules = '';
  /** A width being dragged, shown over the view's. */
  #preview: { id: string; width: number } | undefined;

  constructor(
    root: HTMLElement,
    actions: GridActions,
    /** Lets go of the window and the rows once it aborts (the table gone). */
    signal: AbortSignal,
    words: GridWords = ROW_WORDS,
  ) {
    this.#actions = actions;
    this.#words = words;
    this.#table.setAttribute('role', 'grid');
    const foot = el('tfoot');
    this.#table.append(this.#caption, this.#head, this.#body, foot);
    this.addButton = iconButton('plus', 'Add a property');
    this.addButton.classList.add('db-add-property');
    this.addButton.setAttribute('aria-haspopup', 'dialog');
    this.addButton.setAttribute('aria-expanded', 'false');
    this.addButton.addEventListener('click', () =>
      actions.addProperty(this.addButton),
    );
    this.newRowButton = button(words.newRow, () => actions.newRow(), {
      className: 'quiet small db-new-row',
      title: words.newRowTitle,
    });
    const menus = el('div', { className: 'db-menus' });
    root.replaceChildren(
      this.#wrap,
      this.#empty,
      this.#loading,
      this.newRowButton,
      menus,
    );
    this.#view = createVirtualList<DatabaseRow>({
      container: this.#body,
      key: (row) => row.id,
      render: (row, index) => this.#renderRow(row, index),
      spacer: () => {
        // Spans every column, however many come later (1000 is the most).
        const cell = el('td');
        cell.colSpan = 1000;
        const tr = el('tr', {}, cell);
        tr.setAttribute('aria-hidden', 'true');
        return tr;
      },
      keep: () => [this.#roving?.row],
      rowHeight: ROW_HEIGHT,
    });
    createColumnDrag({
      head: this.#head,
      columns: () => this.#columns.map((c) => c.id),
      resize: (id, width) => actions.resize(id, width),
      preview: (id, width) => {
        this.#preview = width === undefined ? undefined : { id, width };
        this.#widths(this.#model?.widths ?? {});
      },
      move: (id, to) => actions.moveColumn(id, to),
      signal,
    });
    signal.addEventListener('abort', () => this.#view.dispose());
    this.#footer = createTableFooter({
      menus,
      within: () => this.#wrap,
      choose: (column, calculation) => actions.calculate(column, calculation),
    });
    foot.append(this.#footer.row);
    this.#follow();
  }

  /** The cell holding the tab stop. */
  get roving(): CellRef | undefined {
    return this.#roving;
  }

  /** Draws `model`; cells already drawn are filled in place. */
  draw(model: GridModel): void {
    const hadFocus = this.#body.contains(document.activeElement);
    const before = this.#model?.rows;
    this.#model = model;
    this.#columns = [{ id: TITLE_FIELD }, ...model.properties];
    const sorts = [...(model.sorted ?? [])].join();
    const columns = `${columnsKey(this.#columns)}\n\n${sorts}`;
    const rows = model.rows.map((row) => row.id).join('\n');
    this.#keepRoving(model.rows, before);
    if (columns !== this.#drawnColumns) this.#drawHead();
    if (columns !== this.#drawnColumns || rows !== this.#drawnRows) {
      this.#view.setItems(model.rows);
    } else {
      this.#view.update(model.rows);
      this.#refill(model.rows);
    }
    this.#drawnColumns = columns;
    this.#drawnRows = rows;
    this.#drawRest(model);
    this.#drawSelection(model);
    this.#table.dataset.wrap = String(model.wrap);
    this.#widths(model.widths);
    const roving = this.#roving;
    if (hadFocus && roving && !this.#body.contains(document.activeElement)) {
      this.focus(roving.row, roving.column);
    }
  }

  /** The cell (`rowId`, `column`), if drawn. */
  cell(rowId: string, column: string): HTMLButtonElement | undefined {
    const tr = this.#view.row(rowId);
    return tr ? cellIn(tr, column) : undefined;
  }

  /** Gives the keyboard to the cell, drawing and scrolling to it. */
  /**
   * A column's menu closed by key while its heading has the keyboard: the
   * keyboard goes back to that column's cell in the row it was on.
   */
  focusFromHeading(): void {
    const on = document.activeElement;
    const column = on instanceof HTMLElement ? on.dataset.column : '';
    const row = this.roving?.row;
    if (on?.classList.contains('db-heading') && column && row) {
      this.focus(row, column);
    }
  }

  focus(rowId: string, column: string): void {
    this.#setRoving(rowId, column);
    const tr = this.#view.reveal(rowId);
    const target = tr && cellIn(tr, column);
    if (!target) return;
    target.tabIndex = 0;
    target.focus();
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Property `id`'s heading button. */
  heading(id: string): HTMLButtonElement | undefined {
    return (
      this.#head.querySelector<HTMLButtonElement>(
        `.db-heading[data-column="${CSS.escape(id)}"]`,
      ) ?? undefined
    );
  }

  /** Column `id`'s width as drawn, without its padding. */
  columnWidth(id: string): number | undefined {
    const cell =
      this.#body.querySelector<HTMLElement>(
        `.db-cell[data-column="${CSS.escape(id)}"]`,
      ) ?? this.heading(id);
    return cell ? cell.getBoundingClientRect().width : undefined;
  }

  /** Opens column `id`'s calculation menu. */
  openCalculation(id: string): void {
    this.#footer.open(id);
  }

  #renderRow(row: DatabaseRow, index: number): HTMLElement {
    const tr = el('tr');
    tr.dataset.id = row.id;
    const box = selectBox('');
    tr.setAttribute('aria-rowindex', String(index + 2));
    const filler = el('td', { className: 'db-filler' });
    filler.setAttribute('aria-hidden', 'true');
    tr.append(el('td', { className: 'db-select' }, box), filler);
    this.#fillRow(tr, row);
    this.#mark(tr, row);
    return tr;
  }

  /** Puts the row's cells in `tr`, between its box and filler. */
  #fillRow(tr: HTMLElement, row: DatabaseRow): void {
    const roving = this.#roving;
    const runs = columnRuns(this.#columns, (c) => this.#look(row, c).absent);
    tr.dataset.runs = runs.map((run) => run.length).join(' ');
    const cells = runs.map((run) => {
      const [column] = run as [Column];
      const cell = makeCell(column, this.#look(row, column));
      markRun(cell, run);
      if (roving?.row === row.id && run.some((c) => c.id === roving.column)) {
        cell.tabIndex = 0;
      }
      if (isTitle(column) && this.#model?.focusKey) {
        cell.dataset.focusKey = this.#model.focusKey(row.id);
      }
      const td = el('td', {}, cell);
      if (run.length > 1) td.colSpan = run.length;
      return td;
    });
    const [box, ...rest] = [...tr.children];
    for (const old of rest.slice(0, -1)) old.remove();
    box?.after(...cells);
  }

  #look(row: DatabaseRow, column: Column) {
    const has = this.#model?.has;
    return {
      row,
      icon: this.#model?.icons.get(row.id) ?? '',
      connected: this.#model?.connected ?? true,
      absent: has !== undefined && !isTitle(column) && !has(row.id, column.id),
      marks: isTitle(column) ? this.#model?.marks?.(row.id) : undefined,
    };
  }

  #drawHead(): void {
    const tr = el('tr');
    tr.setAttribute('aria-rowindex', '1');
    const menu = (id: string) => this.#actions.headerMenu(id);
    const add = el('th', { className: 'db-filler' }, this.addButton);
    const all = el('th', { className: 'db-select' }, this.#all);
    const way = (id: string) => this.#model?.sorted?.get(id);
    tr.append(
      all,
      ...this.#columns.map((c) => heading(c, menu, way(c.id))),
      add,
    );
    this.#head.replaceChildren(tr);
  }

  /** Marks drawn row `tr` selected or not, with its box. */
  #mark(tr: HTMLElement, row: DatabaseRow): void {
    const on = this.#model?.selected.has(row.id) ?? false;
    const box = tr.querySelector<HTMLInputElement>('input.db-select-box');
    if (box) {
      box.checked = on;
      box.setAttribute('aria-label', `Select ${row.title || 'Untitled'}`);
    }
    tr.setAttribute('aria-selected', String(on));
    tr.dataset.selected = String(on);
  }

  /** The heading's box and the table's mark, for the selection. */
  #drawSelection(model: GridModel): void {
    const count = model.rows.filter((r) => model.selected.has(r.id)).length;
    this.#all.checked = count > 0 && count === model.rows.length;
    this.#all.indeterminate = count > 0 && count < model.rows.length;
    this.#all.disabled = model.rows.length === 0;
    this.#table.dataset.selecting = String(count > 0);
    for (const row of model.rows) {
      const tr = this.#view.row(row.id);
      if (tr) this.#mark(tr, row);
    }
  }

  /** Fills in place every drawn cell whose look changed. */
  #refill(rows: readonly DatabaseRow[]): void {
    for (const row of rows) {
      const tr = this.#view.row(row.id);
      if (!tr) continue;
      const runs = columnRuns(this.#columns, (c) => this.#look(row, c).absent);
      // A row whose blank runs changed (it moved project) draws its cells.
      if (tr.dataset.runs !== runs.map((run) => run.length).join(' ')) {
        this.#fillRow(tr, row);
        continue;
      }
      for (const column of this.#columns) {
        const cell = cellIn(tr, column.id);
        if (cell?.dataset.run && cell.dataset.column !== column.id) continue;
        const look = this.#look(row, column);
        if (cell && cell.dataset.look !== cellKey(column, look)) {
          fillCell(cell, column, look);
        }
      }
    }
  }

  /** The counts, footer, empty and loading text, and what needs the host. */
  #drawRest(model: GridModel): void {
    this.#table.setAttribute('aria-rowcount', String(model.rows.length + 1));
    // The box column comes first.
    this.#table.setAttribute('aria-colcount', String(this.#columns.length + 1));
    this.#caption.textContent = rowCount(model.rows.length);
    const fields = this.#columns.flatMap(
      (c) => fieldOf(model.properties, c.id) ?? [],
    );
    this.#footer.draw(fields, model.rows, model.calculations);
    this.#empty.hidden = !model.loaded || model.rows.length > 0;
    this.#empty.textContent = model.narrowed
      ? this.#words.narrowed
      : this.#words.empty;
    this.#loading.hidden = model.loaded;
    this.newRowButton.disabled = !model.connected;
    if (model.connected) this.addButton.removeAttribute('aria-disabled');
    else this.addButton.setAttribute('aria-disabled', 'true');
  }

  /** Sets the columns' widths the view keeps, in the grid's own sheet. */
  #widths(widths: Readonly<Record<string, number>>): void {
    const preview = this.#preview;
    const shown = preview ? { ...widths, [preview.id]: preview.width } : widths;
    const rules = Object.entries(shown)
      .map(([id, width]) => {
        const column = `[data-column="${CSS.escape(id)}"]`;
        const size = `width: ${width}px; min-width: ${width}px; max-width: ${width}px;`;
        return `.db-table button.db-cell${column} { ${size} } .db-table th${column} { min-width: ${width}px; } .db-table th${column} .db-heading-text { max-width: none; }`;
      })
      .join('\n');
    if (rules === this.#rules) return;
    this.#rules = rules;
    // Adopted once a view first sets a width.
    if (!document.adoptedStyleSheets.includes(this.#sheet)) {
      document.adoptedStyleSheets = [
        ...document.adoptedStyleSheets,
        this.#sheet,
      ];
    }
    this.#sheet.replaceSync(rules);
  }

  /** Keeps the tab stop on a row and column still there, or the nearest. */
  #keepRoving(
    rows: readonly DatabaseRow[],
    before: readonly DatabaseRow[] | undefined,
  ): void {
    const roving = this.#roving;
    if (!roving) {
      const first = rows[0];
      this.#roving = first && { row: first.id, column: TITLE_FIELD };
      return;
    }
    const column = this.#columns.some((c) => c.id === roving.column)
      ? roving.column
      : TITLE_FIELD;
    if (rows.some((r) => r.id === roving.row)) {
      this.#roving = { row: roving.row, column };
      return;
    }
    // The row went: the one that took its place takes the tab stop.
    const at = before?.findIndex((r) => r.id === roving.row) ?? -1;
    const near = rows[Math.min(Math.max(at, 0), rows.length - 1)];
    this.#roving = near && { row: near.id, column };
  }

  #setRoving(rowId: string, column: string): void {
    const roving = this.#roving;
    if (roving?.row === rowId && roving.column === column) return;
    const before = roving && this.cell(roving.row, roving.column);
    if (before) before.tabIndex = -1;
    this.#roving = { row: rowId, column };
    const now = this.cell(rowId, column);
    if (now) now.tabIndex = 0;
  }

  /** The cells' focus, clicks and keys. */
  #follow(): void {
    this.#body.addEventListener('focusin', (event) => {
      const at = cellOfEvent(event);
      if (at?.cell !== event.target) return;
      this.#setRoving(at.row, at.column);
      this.#actions.focused(at.row);
    });
    // A click with Ctrl or Shift picks rows rather than what it would do:
    // no text selected, no focus moved, nothing opened (#998).
    this.#body.addEventListener(
      'mousedown',
      (event) => {
        if (picks(event) && cellOfEvent(event)) event.preventDefault();
      },
      true,
    );
    this.#body.addEventListener('click', (event) => {
      const box = boxOfEvent(event);
      if (box) {
        this.#actions.select(box, keysOf(event, true));
        return;
      }
      const at = cellOfEvent(event);
      if (!at) return;
      if (picks(event)) {
        this.#actions.select(at.row, keysOf(event, false));
        return;
      }
      // A relation's chip opens what it links.
      if (openChip(event)) return;
      const kind = at.column === TITLE_FIELD ? 'open' : 'edit';
      this.#actions.act(at.row, at.column, { kind });
    });
    this.#body.addEventListener('keydown', (event) => this.#onKey(event));
    this.#all.addEventListener('click', () =>
      this.#actions.selectAll(this.#all.checked),
    );
  }

  #onKey(event: KeyboardEvent): void {
    const on = cellOfEvent(event);
    if (on?.cell !== event.target) return;
    const rows = this.#model?.rows ?? [];
    const columns = this.#columns;
    const at = {
      row: rows.findIndex((r) => r.id === on.row),
      column: columns.findIndex((c) => c.id === on.column),
    };
    const column = columns[at.column];
    if (at.row < 0 || !column) return;
    const action = tableKeyAction(event, {
      at,
      last: { row: rows.length - 1, column: columns.length - 1 },
      column: on.column,
      checkbox: !isTitle(column) && column.type === 'checkbox',
      selecting: (this.#model?.selected.size ?? 0) > 0,
      undoable: this.#actions.undoable(),
    });
    if (!action) return;
    event.preventDefault();
    if (action.kind !== 'move') {
      this.#actions.act(on.row, on.column, action);
      return;
    }
    const to = rows[action.to.row];
    // Moving along a row steps over the rest of a blank run.
    const index =
      action.to.row === at.row
        ? pastRun(
            on.cell,
            columns,
            action.to.column,
            action.to.column - at.column,
          )
        : action.to.column;
    const toColumn = columns[index];
    if (to && toColumn) this.focus(to.id, toColumn.id);
  }
}
