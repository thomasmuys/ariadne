import {
  PAGE_CONTENT_FIELD,
  positionBetween,
  type CsvImported,
  type CsvPreview,
  type DatabaseRow,
  type DatabaseTable,
  type LinkWords,
  type Page,
  type Person,
  type Property,
  type RowValues,
} from '@ariadne/contracts';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type * as Y from 'yjs';
import type { WorkspaceDb } from '../db/index.ts';
import { pages as pageRows } from '../db/schema.ts';
import { editPage } from '../page-edit.ts';
import { PageError, sliced } from '../page-rows.ts';
import type { PageStore } from '../pages.ts';
import { linkWords } from './link-input.ts';
import { formulaRowsAmong } from './formulas.ts';
import { listPeople } from './people.ts';
import { PropertyChangeStore } from './property-changes.ts';
import { RowPropertyStore, type DatabaseChange } from './properties.ts';
import { readRows, readTable } from './query.ts';
import { copiedValues, copyRowPages } from './row-copy.ts';
import { rowsUnder } from './row-pages.ts';
import { changedIds, rollupsToRead, type Related } from './rollup-changes.ts';
import { databaseOfRows, liveRowIds, propertiesOf } from './row-values.ts';
import type { InputValue } from './row-input.ts';
import { rowIdsOf } from './row-text.ts';
import { databasesAmong } from './store.ts';
import type { TaskRows } from './task-rows.ts';
import { databaseName, isTaskDatabase } from './task-database.ts';
import { RowTemplateStore } from './templates.ts';
import { exportCsv } from './csv/csv-export.ts';
import { importCsv, previewCsv } from './csv/csv-import.ts';
import { duplicateDatabase } from './duplicate.ts';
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
  /** Row templates and the default one New starts from (#914). */
  readonly templates: RowTemplateStore;
  #viewListeners = new Set<(change: ViewsChange) => void>();
  #listeners = new Set<(change: DatabaseChange) => void>();
  #db: WorkspaceDb;
  #pages: PageStore;

  constructor(db: WorkspaceDb, pages: PageStore, tasks?: TaskRows) {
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
      // Rows of the same database whose rollups read the changed rows go
      // out in the same event, so a view hears of one change once.
      const found = this.#toReadAgain({
        to: 'database',
        databaseId: change.databaseId,
        ids: change.rows,
      });
      const same = found.get(change.databaseId);
      found.delete(change.databaseId);
      const rows =
        same === undefined || change.rows === null
          ? change.rows
          : same === null
            ? null
            : [...new Set([...change.rows, ...same])];
      for (const listener of this.#listeners) {
        listener({
          databaseId: change.databaseId,
          rows,
          origin: change.origin,
        });
      }
      this.#tell(found, change.origin);
      // The task views read a project's properties as task changes (#1162),
      // and its tasks' values changed here as theirs (#1166).
      if (!change.tasksTold && isTaskDatabase(db, change.databaseId)) {
        tasks?.fields.told(change.origin);
      }
    };
    const pagesChanged = changedIds(db, 'pages');
    pages.onChange((change) => {
      if (change.kind !== 'tree') return;
      const ids = pagesChanged();
      const found = this.#toReadAgain({ to: 'pages', ids });
      // A renamed row's formulas may read its title (#913).
      for (const [databaseId, rows] of this.#formulaRows(ids)) {
        const known = found.get(databaseId);
        found.set(
          databaseId,
          rows === null || known === null
            ? null
            : [...new Set([...(known ?? []), ...rows])],
        );
      }
      this.#tell(found, change.origin);
    });
    if (tasks) {
      // Fields changed in the task store: the open task's block reads again.
      tasks.fields.onProperties((databaseId, origin) => {
        for (const listener of this.#listeners) {
          listener({ databaseId, rows: null, origin });
        }
      });
      const tasksChanged = changedIds(db, 'tasks');
      tasks.onChange((change) => {
        if (change.kind !== 'list') return;
        this.#rollUp({ to: 'tasks', ids: tasksChanged() }, undefined);
        // Rows a task's two-way relation linked or unlinked (#1166).
        for (const [databaseId, rows] of change.linked ?? []) {
          changed({
            databaseId,
            rows: [...rows],
            origin: change.origin,
            tasksTold: true,
          });
        }
      });
    }
    this.rows = new RowPropertyStore(db, changed, {
      history: pages.rowHistory,
      ...(tasks ? { tasks } : {}),
    });
    this.properties = new PropertyChangeStore(db, changed);
    this.templates = new RowTemplateStore(db, pages, this.rows);
    this.views = new DatabaseViewStore(db, (change) => {
      for (const listener of this.#viewListeners) listener(change);
    });
    pages.onChange((change) => {
      if (change.kind !== 'values') return;
      changed({
        databaseId: change.database,
        rows: change.rows,
        origin: change.origin,
      });
    });
  }

  /**
   * Tells views of the rows whose rollups read what `related` names
   * (#1140): they hold nothing new themselves, so search has nothing to
   * index and no rollup reads a rollup (`canBeRolledUp`), which ends the chain here.
   */
  #rollUp(related: Related, origin: unknown): void {
    this.#tell(this.#toReadAgain(related), origin);
  }

  #toReadAgain(related: Related): Map<string, string[] | null> {
    try {
      return this.#db.transaction((tx) => rollupsToRead(tx, related));
    } catch (error) {
      console.error('[host] could not find rollups to read again', error);
      return new Map();
    }
  }

  #formulaRows(ids: readonly string[] | null): Map<string, string[] | null> {
    try {
      return this.#db.transaction((tx) => formulaRowsAmong(tx, ids));
    } catch (error) {
      console.error('[host] could not find formulas to read again', error);
      return new Map();
    }
  }

  #tell(found: Map<string, string[] | null>, origin: unknown): void {
    for (const [databaseId, rows] of found) {
      for (const listener of this.#listeners) {
        listener({ databaseId, rows, origin });
      }
    }
  }

  /** Database `id`'s properties and live rows, in order. */
  table(id: string): DatabaseTable {
    return readTable(this.#db, id);
  }

  /** Database `id`'s name: its page's title, or its project's name. */
  nameOf(id: string): string {
    return databaseName(this.#db, id);
  }

  /**
   * Database `id`'s properties, in order, without its rows: a database
   * page's, or a project's tasks' (#1166).
   */
  propertiesOf(id: string): Property[] {
    return this.#db.transaction((tx) => {
      if (!databasesAmong(tx, [id]).has(id) && !isTaskDatabase(tx, id)) {
        throw new PageError('That page is not a database.');
      }
      return propertiesOf(tx, id);
    });
  }

  /** People a person property can name, best first (#1139). */
  people(search?: string): Person[] {
    return listPeople(this.#db, search);
  }

  /** Names for the rows, tasks, pages and identities `rows` link. */
  linkWords(rows: readonly { values: RowValues }[]): Required<LinkWords> {
    return linkWords(this.#db, rows);
  }

  /** The live rows of database `id` among `ids`, in order. */
  rowsOf(id: string, ids: readonly string[]): DatabaseRow[] {
    return readRows(this.#db, id, ids);
  }

  /**
   * Adds rows at the end of database `databaseId`, each with its values and
   * blocks, all or none: a bad value adds no row. With `asTemplate`, they
   * are row templates (#914). Returns their ids.
   */
  addRows(
    databaseId: string,
    rows: readonly NewRow[],
    origin: unknown,
    { asTemplate = false }: { asTemplate?: boolean } = {},
  ): string[] {
    const pages = this.#pages;
    if (!pages.databases.is(databaseId)) {
      throw new PageError('That page is not a database.');
    }
    // Pages' events wait until every row is in.
    return pages.hold(() =>
      this.#db.transaction(() => {
        const ids = pages.createChildren(
          databaseId,
          rows.map(({ title }) => ({ title, isTemplate: asTemplate })),
          origin,
        );
        rows.forEach(({ blocks }, at) => {
          if (blocks.length > 0) {
            editPage(
              pages,
              ids[at]!,
              (doc) => doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks),
              origin,
            );
          }
        });
        const changes = rows
          .map(({ values }, at) => ({ rowId: ids[at] ?? '', values }))
          .filter(({ values }) => Object.keys(values).length > 0);
        // Last, so nothing after it can roll back what it told views.
        if (changes.length > 0) {
          this.rows.setInput(changes, {
            origin,
            ariadneOwn: 'skip',
            newRows: true,
          });
        }
        return ids;
      }),
    );
  }

  /**
   * Copies rows `ids` of database `databaseId`, each right after itself
   * (#998): title, icon, text and values; an ID gets the next number when
   * the copy is first read. All or none. Answers with the copies' ids, in
   * the order of `ids`.
   */
  duplicateRows(
    databaseId: string,
    ids: readonly string[],
    origin: unknown,
  ): string[] {
    const pages = this.#pages;
    const unique = [...new Set(ids)];
    return pages.hold(() =>
      this.#db.transaction((tx) => {
        this.#ownRows(databaseId, unique);
        // The rows in order, read once: each copy goes between its
        // original and the row after it, which no other copy takes.
        const order = tx
          .select()
          .from(pageRows)
          .where(rowsUnder(databaseId))
          .orderBy(asc(pageRows.position))
          .all();
        const at = new Map(order.map((row, index) => [row.id, index]));
        const originals = unique.map((id) => {
          const original = order[at.get(id) ?? -1];
          if (!original) throw new PageError('Page not found');
          return original;
        });
        const created = copyRowPages(
          { tx, pages },
          databaseId,
          originals,
          origin,
        );
        const place = tx
          .update(pageRows)
          .set({ position: sql`${sql.placeholder('position')}` })
          .where(eq(pageRows.id, sql.placeholder('id')))
          .prepare();
        originals.forEach((original, i) => {
          const index = at.get(original.id)!;
          const position = positionBetween(
            original.position,
            order[index + 1]?.position,
          );
          const id = created[i]!;
          if (position === undefined)
            pages.move(id, databaseId, index + 1, origin);
          else place.run({ id, position });
        });
        const changes = copiedValues(tx, databaseId, unique, created);
        // Last, so nothing after it can roll back what it told views.
        if (changes.length > 0) this.rows.setInitialValues(changes, origin);
        return created;
      }),
    );
  }

  /**
   * Moves rows `ids` of database `databaseId` to the trash in one go
   * (#998). Answers with every page that left the tree.
   */
  trashRows(databaseId: string, ids: readonly string[], origin: unknown) {
    // Rows gone meanwhile (another window, an agent) are passed over.
    const own = liveRowIds(this.#db, databaseId, ids);
    if (own.size === 0) return [];
    return this.#pages.trash.putMany(
      ids.filter((id) => own.has(id)),
      origin,
    );
  }

  /**
   * Puts rows `ids` that left database `databaseId` for the trash back in
   * their places (#998); others are passed over. Answers with their ids.
   */
  restoreRows(databaseId: string, ids: readonly string[], origin: unknown) {
    const own = sliced([...new Set(ids)]).flatMap((slice) =>
      this.#db
        .select({ id: pageRows.id })
        .from(pageRows)
        .where(
          and(
            inArray(pageRows.id, slice),
            eq(pageRows.trashedParentId, databaseId),
          ),
        )
        .all()
        .map((row) => row.id),
    );
    const back = new Set(
      this.#pages.trash.untrashMany(own, origin).map((page) => page.id),
    );
    return [...new Set(ids)].filter((id) => back.has(id));
  }

  /** Refuses unless every one of `ids` is a live row of `databaseId`. */
  #ownRows(databaseId: string, ids: readonly string[]): void {
    if (databaseOfRows(this.#db, ids) !== databaseId) {
      throw new PageError('Those rows are in another database.');
    }
  }

  /**
   * Copies database `id` right after it, with its rows when `withRows`
   * (#914). Answers with the copy.
   */
  duplicate(id: string, withRows: boolean, origin: unknown): Page {
    return duplicateDatabase(
      { db: this.#db, pages: this.#pages, rows: this.rows },
      id,
      withRows,
      origin,
    );
  }

  /** What CSV text holds, read before an import (#914). */
  previewCsv(text: string): CsvPreview {
    return previewCsv(text);
  }

  /**
   * Makes a new database from CSV text (#914): its first column the rows'
   * titles, each other column a property of the type in `types` (guessed
   * when left out; null skips it). All or none.
   */
  importCsv(
    input: Parameters<typeof importCsv>[1],
    origin: unknown,
  ): CsvImported {
    return importCsv(
      { db: this.#db, pages: this.#pages, databases: this },
      input,
      origin,
    );
  }

  /** Database `databaseId`'s rows as CSV, as view `viewId` shows them. */
  exportCsv(input: { databaseId: string; viewId?: string | undefined }): {
    fileName: string;
    text: string;
  } {
    const title = this.#pages
      .list()
      .find((page) => page.id === input.databaseId)?.title;
    return exportCsv(this, input, title ?? '');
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
