import type { Page } from '@ariadne/contracts';
import type { Shell } from '../../shell.ts';
import { didAction } from '../../tips/actions.ts';
import { renameRow } from './row-actions.ts';
import { createRowPeek, type RowPeek } from './row-peek.ts';

/*
 * Opening a database's row (#996, #909): as a page, or beside the table or
 * cards in the peek, which follows the row the keyboard moves to and
 * closes when the row leaves the database shown.
 */

export interface TablePeekOptions {
  shell: Shell;
  /** The panel the peek shows a row in. */
  root: HTMLElement;
  /** The database shown, if any. */
  database(): Page | undefined;
  /** The peek closed: `byKey` when Escape or its button closed it. */
  closed(byKey: boolean, row: string | undefined): void;
  /** Stops following the host once it aborts (its table gone). */
  signal?: AbortSignal | undefined;
}

export class TablePeek {
  #options: TablePeekOptions;
  #peek: RowPeek;

  constructor(options: TablePeekOptions) {
    const { shell } = options;
    this.#options = options;
    this.#peek = createRowPeek({
      root: options.root,
      api: shell.api,
      showError: (error) => shell.showError(error),
      notify: (text, action) => shell.showNotice(text, action),
      rename: (id, title) => renameRow(shell, id, title, { soon: true }),
      open: (id) => this.open(id),
      closed: (byKey) => options.closed(byKey, this.#closing),
      signal: options.signal,
    });
  }

  /** The row being closed, for `closed`. */
  #closing: string | undefined;

  /** The row shown beside, if the peek is open. */
  get rowId(): string | undefined {
    return this.#peek.rowId;
  }

  /** Opens row `id` as a page. */
  open(id: string): void {
    didAction('database-row-opened');
    this.close();
    this.#options.shell.run(this.#options.shell.openPage(id));
  }

  /** Shows row `id` beside the view. */
  show(id: string): void {
    const page = this.#pageOf(id);
    const database = this.#options.database();
    if (!page || !database) return;
    didAction('database-row-peeked');
    this.#peek.show(page, database.id);
  }

  /** An open peek follows the row the keyboard moved to. */
  follow(id: string): void {
    if (this.rowId !== undefined && this.rowId !== id) this.show(id);
  }

  /** Puts the keyboard on the title of the row shown. */
  focus(): void {
    this.#peek.focus();
  }

  close(byKey = false): void {
    this.#closing = this.rowId;
    this.#peek.close(byKey);
    this.#closing = undefined;
  }

  /** The database shown changed or its pages did: keep the row current. */
  follows(database: Page | undefined): void {
    const id = this.rowId;
    const page = id === undefined ? undefined : this.#pageOf(id);
    if (id !== undefined && page?.parentId !== database?.id) this.close();
    else if (page) this.#peek.update(page);
  }

  setConnected(connected: boolean): void {
    this.#peek.setConnected(connected);
  }

  #pageOf(id: string): Page | undefined {
    return this.#options.shell.pages.find((page) => page.id === id);
  }
}
