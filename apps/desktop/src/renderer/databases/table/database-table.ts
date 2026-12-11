import {
  DATABASE_FULL_TEXT,
  MAX_DATABASE_PROPERTIES,
  DEFAULT_VIEW_SETTINGS,
  TITLE_FIELD,
  type Calculation,
  type DatabaseRow,
  type DatabaseViewSettings,
  type Page,
  type Property,
  type RowProperties,
} from '@ariadne/contracts';
import { el } from '../../dom.ts';
import type { Shell } from '../../shell.ts';
import { didAction } from '../../tips/actions.ts';
import { clearWithUndo } from '../property-block.ts';
import { createEditors, type Editors } from '../property-editors.ts';
import { editInPlace, type TextEdit } from '../property-line.ts';
import { rowsOf } from '../rows.ts';
import { DatabaseViews } from '../views/database-views.ts';
import { shownRows } from '../views/shown-rows.ts';
import {
  shownProperties,
  withColumnAt,
  withHidden,
  withWidth,
} from '../views/view-columns.ts';
import { ViewToolbar } from '../views/view-toolbar.ts';
import { createColumnMenus, type ColumnMenus } from './column-menu.ts';
import { renameRow, trashRow } from './row-actions.ts';
import { createRowPeek, type RowPeek } from './row-peek.ts';
import { TableGrid, type CellRef, type GridModel } from './table-grid.ts';
import type { TableKeyAction } from './table-keys.ts';
import { TableRows } from './table-rows.ts';

/*
 * A database page's rows as a table (#996), under its title: every
 * property edits in its cell with the property block's own controls, the
 * title renames, Add a property ends the header and New row the table, a
 * row opens as a page or beside the table, and each column's footer totals
 * it. Rows and values follow every window and agent.
 */

export interface DatabaseTableOptions {
  shell: Shell;
  /** The section under the page's title that holds the table. */
  root: HTMLElement;
  /** The panel the peek shows a row in. */
  peekRoot: HTMLElement;
  /** Adds a row at the end. */
  newRow(): void;
  /** Takes the keyboard when Escape leaves the table. */
  onLeave(): void;
}

/** The title, edited in its cell as a text property would be. */
const TITLE: Property = {
  id: TITLE_FIELD,
  databaseId: '',
  name: 'Title',
  type: 'text',
  options: {},
};

/** Where the keyboard can go and still count as in the table. */
const BESIDE = '.property-popover, .menu-floating, #palette, #notice';

export class DatabaseTable {
  #shell: Shell;
  #options: DatabaseTableOptions;
  #rows: TableRows;
  #editors: Editors;
  #columns: ColumnMenus;
  #grid: TableGrid;
  #peek: RowPeek;
  #database: Page | undefined;
  #connected = true;
  /** The keyboard was last in the table, its menus or the palette. */
  #active = false;
  /** A redraw waited for a field, menu or popover on a cell. */
  #held = false;
  #views: DatabaseViews;
  #toolbar: ViewToolbar;
  /** Words the search narrows the rows to. */
  #search = '';
  /**
   * Rows changed or added here since the view's filter, sorts or search
   * last changed: they stay in sight, so nothing vanishes under the user.
   */
  #pinned = new Set<string>();
  #pinnedFor = '';
  /** The row an editor opened on. */
  #editingRow: string | undefined;
  #titleEdit: TextEdit | undefined;
  /** A property to give the keyboard once it shows (added, restored). */
  #reveal: string | undefined;

  constructor(options: DatabaseTableOptions) {
    const { shell } = options;
    this.#shell = shell;
    this.#options = options;
    const showError = (error: unknown) => shell.showError(error);
    this.#rows = new TableRows({
      api: shell.api,
      showError,
      changed: () => this.#draw(),
    });
    this.#views = new DatabaseViews({
      api: shell.api,
      storage: window.localStorage,
      notify: (text, action) => shell.showNotice(text, action),
      showError,
      changed: () => this.#draw(),
    });
    this.#toolbar = new ViewToolbar({
      views: this.#views,
      properties: () => this.#rows.properties(),
      connected: () => this.#connected,
      searched: (words) => {
        this.#search = words;
        this.#draw();
      },
      run: (work) => shell.run(work),
    });
    this.#editors = this.#makeEditors();
    this.#columns = this.#makeColumnMenus();
    const gridRoot = el('div', { className: 'db-grid' });
    options.root.replaceChildren(this.#toolbar.element, gridRoot);
    this.#grid = new TableGrid(gridRoot, {
      act: (row, column, action) => this.#act(row, column, action),
      headerMenu: (id) => this.#columns.open(id),
      addProperty: (anchor) => this.#addProperty(anchor),
      newRow: () => options.newRow(),
      calculate: (column, calculation) => this.#choose(column, calculation),
      focused: (row) => this.#followPeek(row),
      resize: (id, width) => this.changeView((s) => withWidth(s, id, width)),
      moveColumn: (id, to) => this.#moveColumn(id, to),
    });
    this.#peek = createRowPeek({
      root: options.peekRoot,
      api: shell.api,
      showError,
      notify: (text, action) => shell.showNotice(text, action),
      rename: (id, title) => renameRow(shell, id, title, { soon: true }),
      open: (id) => this.#openRow(id),
      closed: (byKey) => {
        const at = this.#grid.roving;
        if (byKey && at) this.#grid.focus(at.row, at.column);
      },
    });
    this.#followActive();
    this.#followShown(options.root);
  }

  /** Shows `database`'s rows, or hides the table (undefined). */
  show(next: Page | undefined): void {
    if (next?.id !== this.#database?.id) this.#leave();
    // Turned back into a page: the keyboard goes to the page's text.
    if (!next && this.#options.root.contains(document.activeElement)) {
      this.#options.onLeave();
    }
    this.#database = next;
    this.#options.root.hidden = !next;
    this.#views.show(next?.id);
    this.#rows.show(next, this.#shell.pages);
    const peeked = this.#peek.rowId;
    const page = peeked === undefined ? undefined : this.#pageOf(peeked);
    if (peeked !== undefined && page?.parentId !== next?.id) this.#peek.close();
    else if (page) this.#peek.update(page);
    this.#draw();
  }

  setConnected(connected: boolean): void {
    if (connected === this.#connected) return;
    this.#connected = connected;
    if (!connected) {
      this.#editors.close();
      this.#columns.close();
    }
    this.#peek.setConnected(connected);
    this.#draw();
    // Changes sent while the host was away are lost: read them again.
    if (connected) {
      this.#rows.reload();
      void this.#views.load();
    }
  }

  get showing(): boolean {
    return this.#database !== undefined;
  }

  /** The cell with the tab stop while the keyboard was last in the table. */
  get focused(): CellRef | undefined {
    return this.#active ? this.#grid.roving : undefined;
  }

  get peekOpen(): boolean {
    return this.#peek.rowId !== undefined;
  }

  /** The database's views, for the commands on them. */
  get views(): DatabaseViews {
    return this.#views;
  }

  get toolbar(): ViewToolbar {
    return this.#toolbar;
  }

  /** Changes the view shown's settings, if the host is there. */
  changeView(
    change: (settings: DatabaseViewSettings) => DatabaseViewSettings,
  ): void {
    if (this.#connected) this.#views.change(change);
  }

  /** The properties the view shows, in its order. */
  shownProperties(): Property[] {
    const settings = this.#views.current()?.settings;
    const all = this.#rows.properties();
    return settings ? shownProperties(all, settings) : [...all];
  }

  /** Makes the focused column `step` pixels wider (or narrower). */
  resizeFocusedColumn(step: number): void {
    const column = this.focused?.column;
    const now = column && this.#grid.columnWidth(column);
    if (!column || !now) return;
    this.changeView((s) =>
      withWidth(s, column, (s.widths[column] ?? now) + step),
    );
  }

  /** Moves the focused column one place left or right in the view. */
  moveFocusedColumn(step: -1 | 1): void {
    const column = this.focused?.column;
    const at = this.shownProperties().findIndex((p) => p.id === column);
    if (column && at >= 0) this.#moveColumn(column, at + step);
  }

  /** Runs `action` on the focused cell. */
  act(action: TableKeyAction): void {
    const cell = this.focused;
    if (cell) this.#act(cell.row, cell.column, action);
  }

  /** Moves the keyboard `step` rows from the focused cell. */
  moveRow(step: -1 | 1): void {
    const cell = this.focused;
    if (!cell) return;
    const shown = this.#shownRows();
    const at = shown.findIndex((row) => row.id === cell.row);
    const to = shown[Math.max(0, Math.min(at + step, shown.length - 1))];
    if (to) this.#grid.focus(to.id, cell.column);
  }

  addProperty(): void {
    this.#addProperty(this.#grid.addButton);
  }

  deleteRow(): void {
    const cell = this.focused;
    if (!cell || !this.#connected) return;
    const shown = this.#shownRows();
    const at = shown.findIndex((row) => row.id === cell.row);
    // The keyboard goes on to the row that takes its place.
    const next = shown[at + 1] ?? shown[at - 1];
    if (this.#peek.rowId === cell.row) this.#peek.close();
    this.#shell.run(
      trashRow(this.#shell, cell.row).then(() => {
        if (next) this.#grid.focus(next.id, cell.column);
      }),
    );
  }

  /** Opens the focused column's calculation menu. */
  calculate(): void {
    const cell = this.focused;
    if (cell) this.#grid.openCalculation(cell.column);
  }

  closePeek(): void {
    this.#peek.close(true);
  }

  /** Puts the keyboard on row `id`'s title, or the first row's. */
  focus(id?: string): void {
    // A row just added stays in sight whatever the filter says.
    if (id) this.#pin(id);
    const row = id ?? this.#shownRows()[0]?.id;
    if (row) this.#grid.focus(row, TITLE_FIELD);
    else this.#grid.newRowButton.focus();
  }

  /** Closes the fields, menus and peek over the table, keeping what was typed. */
  #closeAll(): void {
    this.#editors.close();
    this.#titleEdit?.end(true);
    this.#columns.close();
    this.#toolbar.close();
    this.#peek.close();
  }

  /**
   * Another view (Tasks, Home, History, a tab) took the page's place: the
   * peek lies over the window, so it goes with the table, as do its fields.
   */
  #followShown(root: HTMLElement): void {
    if (typeof ResizeObserver === 'undefined') return;
    new ResizeObserver(() => {
      if (root.getClientRects().length > 0) return;
      this.#closeAll();
      this.#active = false;
    }).observe(root);
  }

  #pageOf(id: string): Page | undefined {
    return this.#shell.pages.find((page) => page.id === id);
  }

  /** Leaves the database shown, keeping what was typed. */
  #leave(): void {
    this.#closeAll();
    this.#search = '';
    this.#toolbar.clearSearch();
    this.#pinned.clear();
  }

  #pin(id: string): void {
    this.#pinned.add(id);
  }

  /** The rows the view shows, in its order: filtered, sorted, searched. */
  #shownRows(): readonly DatabaseRow[] {
    const settings = this.#views.current()?.settings;
    const rows = this.#rows.rows();
    if (!settings) return rows;
    const key = JSON.stringify([
      this.#views.current()?.id,
      settings.filter,
      settings.sorts,
      this.#search,
    ]);
    // A new filter, sort or search shows every row as it says.
    if (key !== this.#pinnedFor) {
      this.#pinnedFor = key;
      this.#pinned.clear();
    }
    return shownRows({
      properties: this.#rows.properties(),
      rows,
      settings,
      search: this.#search,
      pinned: this.#pinned,
    });
  }

  #moveColumn(id: string, to: number): void {
    this.changeView((s) => withColumnAt(s, this.#rows.properties(), id, to));
  }

  #draw(): void {
    const database = this.#database;
    if (!database) return;
    // Never under the keys: a field, menu or popover open on a cell waits.
    if (this.#editors.open || this.#columns.isOpen || this.#titleEdit) {
      this.#held = true;
      return;
    }
    this.#held = false;
    this.#toolbar.draw();
    const properties = this.shownProperties();
    this.#grid.draw(this.#gridModel(database.id, properties));
    this.#revealColumn(properties);
  }

  #gridModel(databaseId: string, properties: readonly Property[]): GridModel {
    const pages = rowsOf(databaseId, this.#shell.pages);
    const settings = this.#views.current()?.settings ?? DEFAULT_VIEW_SETTINGS;
    const rows = this.#shownRows();
    return {
      properties,
      rows,
      icons: new Map(pages.map((page) => [page.id, page.icon])),
      calculations: new Map(Object.entries(settings.calculations)),
      widths: settings.widths,
      wrap: settings.wrap,
      narrowed: rows.length < this.#rows.rows().length,
      connected: this.#connected,
      loaded: this.#rows.loaded && this.#views.loaded,
    };
  }

  /** Moves the keys to the column a new property made, once it shows. */
  #revealColumn(properties: readonly Property[]): void {
    const reveal = this.#reveal;
    const row = this.#grid.roving?.row;
    if (reveal && row && properties.some((p) => p.id === reveal)) {
      this.#reveal = undefined;
      this.#grid.focus(row, reveal);
    }
  }

  #drawIfHeld(): void {
    if (this.#held) this.#draw();
  }

  #act(rowId: string, column: string, action: TableKeyAction): void {
    const property = this.#rows.properties().find((p) => p.id === column);
    switch (action.kind) {
      case 'open':
        return this.#openRow(rowId);
      case 'peek':
        return this.#peekRow(rowId);
      case 'leave':
        if (this.peekOpen) return this.#peek.close(true);
        return this.#options.onLeave();
      case 'menu':
        if (property) this.#columns.open(property.id);
        return;
      case 'clear':
        if (property && this.#connected) this.#clear(rowId, property);
        return;
      case 'edit':
        return this.#edit(rowId, property);
      case 'move':
        return this.#grid.focus(rowId, column);
      case 'filter':
        return this.#toolbar.open('filter');
    }
  }

  #edit(rowId: string, property: Property | undefined): void {
    if (!this.#connected) return;
    if (!property) {
      this.#renameInCell(rowId);
      return;
    }
    this.#editingRow = rowId;
    this.#editors.edit(property);
  }

  #clear(rowId: string, property: Property): void {
    clearWithUndo(property, this.#rows.row(rowId), rowId, {
      store: (p, value, forRow) => {
        this.#pin(forRow);
        this.#rows.store(forRow, p, value);
      },
      notify: (text, undo) => this.#shell.showNotice(text, undo),
    });
  }

  #renameInCell(rowId: string): void {
    const cell = this.#grid.cell(rowId, TITLE_FIELD);
    if (!cell) return;
    this.#pin(rowId);
    const titleOf = () => this.#pageOf(rowId)?.title;
    this.#titleEdit = editInPlace({
      cell,
      property: TITLE,
      text: titleOf() ?? '',
      stored: () => titleOf() || undefined,
      save: (value) =>
        renameRow(this.#shell, rowId, typeof value === 'string' ? value : ''),
      dropped: (problem) => this.#shell.showError(new Error(problem)),
      closed: (byKey) => {
        this.#titleEdit = undefined;
        if (byKey) this.#grid.focus(rowId, TITLE_FIELD);
        this.#drawIfHeld();
      },
    });
  }

  #openRow(id: string): void {
    didAction('database-row-opened');
    this.#peek.close();
    this.#shell.run(this.#shell.openPage(id));
  }

  #peekRow(id: string): void {
    const page = this.#pageOf(id);
    if (!page || !this.#database) return;
    didAction('database-row-peeked');
    this.#peek.show(page, this.#database.id);
  }

  /** An open peek follows the row the keyboard moved to. */
  #followPeek(rowId: string): void {
    this.#active = true;
    if (this.peekOpen && this.#peek.rowId !== rowId) this.#peekRow(rowId);
  }

  #addProperty(anchor: HTMLElement): void {
    if (!this.#connected || this.#editors.open) return;
    if (this.#rows.properties().length >= MAX_DATABASE_PROPERTIES) {
      this.#shell.showError(new Error(DATABASE_FULL_TEXT));
      return;
    }
    this.#editingRow = this.#grid.roving?.row;
    anchor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.#editors.add(anchor);
  }

  #choose(column: string, calculation: Calculation | undefined): void {
    this.changeView((settings) => {
      const calculations = { ...settings.calculations };
      if (calculation) calculations[column] = calculation;
      else delete calculations[column];
      return { ...settings, calculations };
    });
  }

  /** The property block's editors, on the cell of the row being edited. */
  #makeEditors(): Editors {
    const blank = (): RowProperties | undefined => {
      const database = this.#database;
      return (
        database && {
          databaseId: database.id,
          properties: [...this.#rows.properties()],
          values: {},
          createdAt: database.updatedAt,
          updatedAt: database.updatedAt,
          createdBy: 'user',
          editedBy: 'user',
        }
      );
    };
    const row = () => this.#editingRow;
    return createEditors({
      api: this.#shell.api,
      showError: (error) => this.#shell.showError(error),
      current: () => {
        const id = row();
        return (id === undefined ? undefined : this.#rows.row(id)) ?? blank();
      },
      rowId: row,
      cell: (id) => {
        const at = row();
        return at === undefined ? undefined : this.#grid.cell(at, id);
      },
      store: (property, value, forRow) => {
        this.#pin(forRow);
        this.#rows.store(forRow, property, value);
      },
      added: (property, focus) => {
        this.#rows.added(property);
        if (focus) this.#reveal = property.id;
        this.#draw();
      },
      closed: () => this.#drawIfHeld(),
    });
  }

  #makeColumnMenus(): ColumnMenus {
    const shell = this.#shell;
    return createColumnMenus({
      api: shell.api,
      notify: (text, action) => shell.showNotice(text, action),
      showError: (error) => shell.showError(error),
      properties: () => this.shownProperties(),
      heading: (id) => this.#grid.heading(id),
      move: (id, step) => {
        const at = this.shownProperties().findIndex((p) => p.id === id);
        if (at >= 0) this.#moveColumn(id, at + step);
      },
      hide: (id) => this.changeView((s) => withHidden(s, id, true)),
      reveal: (id) => {
        this.#reveal = id;
      },
      closed: () => {
        // Closed by key: the keyboard goes back to the column's cell.
        const on = document.activeElement;
        const column = on instanceof HTMLElement ? on.dataset.column : '';
        const row = this.#grid.roving?.row;
        if (on?.classList.contains('db-heading') && column && row) {
          this.#grid.focus(row, column);
        }
        this.#drawIfHeld();
      },
    });
  }

  /** Keeps `#active`: on in the table, off anywhere else but its menus. */
  #followActive(): void {
    document.addEventListener('focusin', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (this.#options.root.contains(target)) this.#active = true;
      else if (!target.closest(BESIDE)) this.#active = false;
    });
  }
}
