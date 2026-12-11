import {
  PAGE_CONTENT_FIELD,
  type DatabaseRow,
  type DatabaseTable,
} from '@ariadne/contracts';
import type * as Y from 'yjs';
import type { WorkspaceDb } from '../db/index.ts';
import { editPage } from '../page-edit.ts';
import { PageError } from '../page-rows.ts';
import type { PageStore } from '../pages.ts';
import { PropertyChangeStore } from './property-changes.ts';
import { RowPropertyStore, type DatabaseChange } from './properties.ts';
import { readRows, readTable } from './query.ts';
import type { InputValue } from './row-input.ts';
import { rowIdsOf } from './row-text.ts';
import { DatabaseViewStore, type ViewsChange } from './views.ts';

/** A row to add: its title, values by property name, and its blocks. */
export interface NewRow {
  title: string;
  values: Readonly<Record<string, InputValue>>;
  blocks: (Y.XmlElement | Y.XmlText)[];
}

/**
 * Databases' properties and row values, shared by the app's calls, agents
 * and the assistant (#935). Every change keeps search's copy of the rows'
 * words current, then goes to `onChange`'s listeners.
 */
export class Databases {
  /** Rows' values, and properties and options added. */
  readonly rows: RowPropertyStore;
  /** Properties renamed, retyped, duplicated, moved and deleted. */
  readonly properties: PropertyChangeStore;
  /** Views: tabs with their own filters, sorts and columns (#997). */
  readonly views: DatabaseViewStore;
  #viewListeners = new Set<(change: ViewsChange) => void>();
  #listeners = new Set<(change: DatabaseChange) => void>();
  #db: WorkspaceDb;
  #pages: PageStore;

  constructor(db: WorkspaceDb, pages: PageStore) {
    this.#db = db;
    this.#pages = pages;
    const changed = (change: DatabaseChange) => {
      try {
        // After the change is stored: search's words are a copy of it.
        db.transaction((tx) =>
          pages.indexRows(change.rows ?? rowIdsOf(tx, change.databaseId)),
        );
      } catch (error) {
        console.error('[host] could not index database rows', error);
      }
      for (const listener of this.#listeners) listener(change);
    };
    this.rows = new RowPropertyStore(db, changed, pages.rowHistory);
    this.properties = new PropertyChangeStore(db, changed);
    this.views = new DatabaseViewStore(db, (change) => {
      for (const listener of this.#viewListeners) listener(change);
    });
    pages.onChange((change) => {
      if (change.kind !== 'values') return;
      changed({
        databaseId: change.database,
        rows: [change.id],
        origin: change.origin,
      });
    });
  }

  /** Database `id`'s properties and live rows, in order. */
  table(id: string): DatabaseTable {
    return readTable(this.#db, id);
  }

  /** The live rows of database `id` among `ids`, in order. */
  rowsOf(id: string, ids: readonly string[]): DatabaseRow[] {
    return readRows(this.#db, id, ids);
  }

  /**
   * Adds rows at the end of database `databaseId`, each with its values and
   * blocks, all or none: a bad value adds no row. Returns their ids.
   */
  addRows(
    databaseId: string,
    rows: readonly NewRow[],
    origin: unknown,
  ): string[] {
    const pages = this.#pages;
    if (!pages.databases.is(databaseId)) {
      throw new PageError('That page is not a database.');
    }
    // Pages' events wait until every row is in.
    return pages.hold(() =>
      this.#db.transaction(() => {
        const ids = rows.map(({ title, blocks }) => {
          const { id } = pages.create(databaseId, title, origin);
          if (blocks.length > 0) {
            editPage(
              pages,
              id,
              (doc) => doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks),
              origin,
            );
          }
          return id;
        });
        const changes = rows
          .map(({ values }, at) => ({ rowId: ids[at] ?? '', values }))
          .filter(({ values }) => Object.keys(values).length > 0);
        // Last, so nothing after it can roll back what it told views.
        if (changes.length > 0) {
          this.rows.setInput(changes, { origin, ariadneOwn: 'skip' });
        }
        return ids;
      }),
    );
  }

  /** Calls `listener` after views change. Returns an unsubscribe. */
  onViewsChange(listener: (change: ViewsChange) => void): () => void {
    this.#viewListeners.add(listener);
    return () => this.#viewListeners.delete(listener);
  }

  /** Calls `listener` after every change. Returns an unsubscribe. */
  onChange(listener: (change: DatabaseChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
