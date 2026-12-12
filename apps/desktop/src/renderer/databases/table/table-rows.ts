import {
  MAX_ROWS_READ_AGAIN,
  type DatabaseRow,
  type Page,
  type Property,
  type PropertyValue,
  type RowProperties,
  type RowValueBefore,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { latestAnswerPer, type Asked } from '../../latest-answer.ts';
import { rowsOf } from '../rows.ts';

/*
 * A database's rows with their values, kept current for its table (#996).
 * Which rows there are, their order, titles and icons come from the
 * window's page list, which follows every window and agent already; the
 * values come from the host, read whole once and then only for the rows a
 * `databases.changed` names, or that the page list gained. Values still on
 * their way to the host show at once over whatever answer lands.
 */

/** The whole table's key in the answers; rows go by their page id. */
const WHOLE = '';

export interface TableRowsOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  showError(error: unknown): void;
  /** Rows, values or properties changed: draw again. */
  changed(): void;
  /** Stops following the host once it aborts (an embedded table gone). */
  signal?: AbortSignal | undefined;
}

/** A row's values as last read, and which request read them. */
interface Read {
  row: DatabaseRow;
  order: number;
}

type Pending = Map<string, PropertyValue | null>;

/** `row` with the values in `pending` laid over it; null takes one off. */
function withPending(row: DatabaseRow, pending: Pending | undefined) {
  if (!pending || pending.size === 0) return row;
  const values = { ...row.values };
  for (const [id, value] of pending) {
    if (value === null) delete values[id];
    else values[id] = value;
  }
  return { ...row, values };
}

/** A row of `page` before its values are read: blank, as the host would. */
const blankRow = (page: Page): DatabaseRow => ({
  id: page.id,
  title: page.title,
  values: {},
  createdAt: page.updatedAt,
  updatedAt: page.updatedAt,
  createdBy: 'user',
  editedBy: 'user',
});

/** A row as `databases.setValue` answers it, for the row's own read. */
const rowOfAnswer = (
  id: string,
  title: string,
  answer: RowProperties,
): DatabaseRow => ({
  id,
  title,
  values: answer.values,
  createdAt: answer.createdAt,
  updatedAt: answer.updatedAt,
  createdBy: answer.createdBy,
  editedBy: answer.editedBy,
});

export class TableRows {
  #options: TableRowsOptions;
  #database: string | undefined;
  #pages: readonly Page[] = [];
  #properties: Property[] = [];
  #loaded = false;
  /** Values by row, from the newest answer that held each row. */
  #reads = new Map<string, Read>();
  /** Values on their way to the host, by row and property. */
  #pending = new Map<string, Pending>();
  /** Rows asked for and not answered, so a page event asks once. */
  #asking = new Set<string>();
  #answers = latestAnswerPer<string>(() => this.#database !== undefined);
  /** The rows in order, rebuilt when the pages, reads or pending change. */
  #shown: DatabaseRow[] | undefined;

  constructor(options: TableRowsOptions) {
    this.#options = options;
    const stop = options.api.onHostEvent((event) => {
      if (event.event !== 'databases.changed') return;
      if (event.data.databaseId !== this.#database) return;
      const { rows } = event.data;
      if (rows === null) void this.#loadWhole();
      else void this.#loadRows(rows);
    });
    options.signal?.addEventListener('abort', stop);
  }

  /** Follows database `database` (undefined for none) over `pages`. */
  show(database: Page | undefined, pages: readonly Page[]): void {
    this.#pages = pages;
    this.#shown = undefined;
    if (database?.id === this.#database) {
      this.#readMissing();
      return;
    }
    this.#database = database?.id;
    this.#properties = [];
    this.#loaded = false;
    this.#reads.clear();
    this.#pending.clear();
    this.#asking.clear();
    this.#answers.drop();
    void this.#loadWhole();
  }

  /** Reads the whole table again: after the host came back. */
  reload(): void {
    void this.#loadWhole();
  }

  /** Whether the first answer for the database followed is in. */
  get loaded(): boolean {
    return this.#loaded;
  }

  properties(): readonly Property[] {
    return this.#properties;
  }

  /** The rows in the database's order, values on their way laid over. */
  rows(): readonly DatabaseRow[] {
    if (this.#shown) return this.#shown;
    const database = this.#database;
    if (!database) return [];
    this.#shown = rowsOf(database, this.#pages).map((page) => {
      const read = this.#reads.get(page.id)?.row ?? blankRow(page);
      // The page list has the title as typed anywhere, the newest one.
      const row = { ...read, title: page.title };
      return withPending(row, this.#pending.get(page.id));
    });
    return this.#shown;
  }

  /** Row `id` as the property editors read it. */
  row(id: string): RowProperties | undefined {
    const row = this.rows().find((r) => r.id === id);
    const databaseId = this.#database;
    if (!row || !databaseId) return undefined;
    const { values, createdAt, updatedAt, createdBy, editedBy } = row;
    const properties = [...this.#properties];
    return {
      databaseId,
      properties,
      values,
      createdAt,
      updatedAt,
      createdBy,
      editedBy,
    };
  }

  /** Stores row `rowId`'s value for `property`; null takes it off. */
  store(rowId: string, property: Property, value: PropertyValue | null): void {
    const forRow: Pending =
      this.#pending.get(rowId) ?? new Map<string, PropertyValue | null>();
    forRow.set(property.id, value);
    this.#pending.set(rowId, forRow);
    // Reads on their way may be older than this value: ask anew.
    const asked = this.#answers.ask(rowId);
    this.#redraw();
    const settle = () => {
      if (forRow.get(property.id) !== value) return;
      forRow.delete(property.id);
      if (forRow.size === 0 && this.#pending.get(rowId) === forRow) {
        this.#pending.delete(rowId);
      }
    };
    this.#options.api
      .call('databases.setValue', { rowId, propertyId: property.id, value })
      .then((answer) => {
        settle();
        if (!asked.stale()) {
          const title = this.#reads.get(rowId)?.row.title ?? '';
          this.#take(rowOfAnswer(rowId, title, answer), asked);
        }
        this.#redraw();
      })
      .catch((error: unknown) => {
        settle();
        this.#redraw();
        this.#options.showError(error);
        void this.#loadRows([rowId]);
      });
  }

  /**
   * Sets `property` to `value` on rows `rowIds` in one host call (#998),
   * shown at once. Answers with the rows changed and what each held, for
   * Undo; undefined when the host refused, which it says.
   */
  async storeMany(
    rowIds: readonly string[],
    property: Property,
    value: PropertyValue | null,
  ): Promise<{ changed: string[]; before: RowValueBefore[] } | undefined> {
    const databaseId = this.#database;
    if (!databaseId || rowIds.length === 0) return undefined;
    const mine = rowIds.map((rowId) => {
      const forRow: Pending =
        this.#pending.get(rowId) ?? new Map<string, PropertyValue | null>();
      forRow.set(property.id, value);
      this.#pending.set(rowId, forRow);
      return { rowId, forRow, asked: this.#answers.ask(rowId) };
    });
    this.#redraw();
    const settle = () => {
      for (const { rowId, forRow } of mine) {
        if (forRow.get(property.id) !== value) continue;
        forRow.delete(property.id);
        if (forRow.size === 0 && this.#pending.get(rowId) === forRow) {
          this.#pending.delete(rowId);
        }
      }
    };
    try {
      const answer = await this.#options.api.call('databases.setMany', {
        databaseId,
        rowIds: [...rowIds],
        propertyId: property.id,
        value,
      });
      // What the host now holds, until the rows are read again: any read
      // asked after this call still lands over it.
      const set: Pending = new Map([[property.id, value]]);
      for (const { rowId, asked } of mine) {
        const read = this.#reads.get(rowId);
        if (!read || read.order > asked.order) continue;
        this.#reads.set(rowId, { ...read, row: withPending(read.row, set) });
      }
      settle();
      this.#redraw();
      return answer;
    } catch (error) {
      settle();
      this.#redraw();
      this.#options.showError(error);
      void this.#loadRows(rowIds);
      return undefined;
    }
  }

  /** Shows a property just added, before the host's change arrives. */
  added(property: Property): void {
    if (property.databaseId !== this.#database) return;
    if (this.#properties.some((p) => p.id === property.id)) return;
    this.#properties = [...this.#properties, property];
    this.#redraw();
  }

  #take(row: DatabaseRow, asked: Asked): void {
    const before = this.#reads.get(row.id);
    if (before && before.order > asked.order) return;
    this.#reads.set(row.id, { row, order: asked.order });
  }

  #redraw(): void {
    this.#shown = undefined;
    this.#options.changed();
  }

  async #loadWhole(): Promise<void> {
    const id = this.#database;
    if (!id) return;
    const asked = this.#answers.ask(WHOLE);
    try {
      const table = await this.#options.api.call('databases.table', { id });
      if (asked.stale() || id !== this.#database) return;
      this.#properties = table.properties;
      for (const row of table.rows) this.#take(row, asked);
      this.#loaded = true;
      this.#redraw();
    } catch (error) {
      if (!asked.stale()) this.#options.showError(error);
    }
  }

  async #loadRows(ids: readonly string[]): Promise<void> {
    const id = this.#database;
    if (!id || ids.length === 0) return;
    const asked = new Map(ids.map((row) => [row, this.#answers.ask(row)]));
    for (const row of ids) this.#asking.add(row);
    try {
      const rows = await this.#options.api.call('databases.rows', {
        databaseId: id,
        ids: [...ids],
      });
      if (id !== this.#database) return;
      for (const row of rows) {
        const mine = asked.get(row.id);
        if (mine && !mine.stale()) this.#take(row, mine);
      }
      this.#redraw();
    } catch (error) {
      if ([...asked.values()].some((a) => !a.stale())) {
        this.#options.showError(error);
      }
    } finally {
      for (const row of ids) this.#asking.delete(row);
    }
  }

  /** Reads rows the page list has and no answer held yet. */
  #readMissing(): void {
    const database = this.#database;
    if (!this.#loaded || !database) return;
    const missing = rowsOf(database, this.#pages)
      .map((page) => page.id)
      .filter((id) => !this.#reads.has(id) && !this.#asking.has(id));
    // `databases.rows` takes so many at once; more means a whole read.
    if (missing.length > MAX_ROWS_READ_AGAIN) void this.#loadWhole();
    else void this.#loadRows(missing);
  }
}
