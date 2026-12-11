import {
  DEFAULT_VIEW_SETTINGS,
  FIRST_VIEW_NAME,
  MAX_DATABASE_VIEWS,
  readViewSettings,
  type DatabaseView,
  type DatabaseViewSettings,
  type DatabaseViewSnapshot,
} from '@ariadne/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { databases, views } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { now, PageError, type Tx } from '../page-rows.ts';

/*
 * Views of a database (#997): named tabs above its rows, each keeping its
 * own filter, sorts and columns. They share the `views` table with the
 * task views, told apart by `database_id`. A database always has one: the
 * first read makes it, and its last view can't be deleted.
 */

type ViewRow = typeof views.$inferSelect;

/** A database's views changed: all of them, in order. */
export interface ViewsChange {
  databaseId: string;
  views: DatabaseView[];
  origin: unknown;
}

/** A view's new name or settings. */
export interface ViewChange {
  name?: string | undefined;
  settings?: DatabaseViewSettings | undefined;
}

const toView = (row: ViewRow): DatabaseView => ({
  id: row.id,
  databaseId: row.databaseId ?? '',
  name: row.name,
  // Entry by entry: what a newer build saved drops only itself.
  settings: readViewSettings(row.settings),
});

function rowsOf(tx: Tx, databaseId: string): ViewRow[] {
  return tx
    .select()
    .from(views)
    .where(eq(views.databaseId, databaseId))
    .orderBy(asc(views.position), asc(views.createdAt))
    .all();
}

function requireView(tx: Tx, id: string): ViewRow {
  const [row] = tx.select().from(views).where(eq(views.id, id)).all();
  if (!row?.databaseId) throw new PageError('That view is gone.');
  return row;
}

function requireDatabase(tx: Tx, id: string): void {
  const [row] = tx
    .select({ id: databases.pageId })
    .from(databases)
    .where(and(eq(databases.pageId, id), isNull(databases.turnedOffAt)))
    .all();
  if (!row) throw new PageError('That page is not a database.');
}

/** Writes positions 0, 1, 2… in `rows`' order where they differ. */
function renumber(tx: Tx, rows: readonly ViewRow[]): void {
  rows.forEach((row, position) => {
    if (row.position === position) return;
    tx.update(views).set({ position }).where(eq(views.id, row.id)).run();
  });
}

/** `rows` with `row` put at place `at` (clamped), the rest in order. */
function placed(rows: readonly ViewRow[], row: ViewRow, at: number) {
  const others = rows.filter((r) => r.id !== row.id);
  const to = Math.max(0, Math.min(at, others.length));
  return [...others.slice(0, to), row, ...others.slice(to)];
}

/** “Table copy”, or “Table copy 2” when that is taken. */
function copyName(name: string, taken: readonly ViewRow[]): string {
  const base = `${name} copy`.slice(0, 55);
  const names = new Set(taken.map((row) => row.name));
  if (!names.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const next = `${base} ${n}`;
    if (!names.has(next)) return next;
  }
}

export class DatabaseViewStore {
  #db: WorkspaceDb;
  #changed: (change: ViewsChange) => void;

  constructor(db: WorkspaceDb, changed: (change: ViewsChange) => void) {
    this.#db = db;
    this.#changed = changed;
  }

  /** Database `databaseId`'s views, making its first if it has none. */
  list(databaseId: string): DatabaseView[] {
    const { rows, made } = this.#db.transaction((tx) => {
      requireDatabase(tx, databaseId);
      const made = rowsOf(tx, databaseId).length === 0;
      return { rows: this.#ensure(tx, databaseId), made };
    });
    const list = rows.map(toView);
    // Another window may show the database too: it hears of the first view.
    if (made) this.#changed({ databaseId, views: list, origin: undefined });
    return list;
  }

  /** Adds a view after view `after`, or at the end. */
  create(
    databaseId: string,
    view: {
      name: string;
      settings?: DatabaseViewSettings | undefined;
      after?: string | undefined;
    },
    origin?: unknown,
  ): DatabaseView {
    return this.#change(databaseId, origin, (tx) => {
      requireDatabase(tx, databaseId);
      // The first view comes before any other, as if the tabs were read.
      const rows = this.#ensure(tx, databaseId);
      if (rows.length >= MAX_DATABASE_VIEWS) {
        throw new PageError(
          `A database keeps ${MAX_DATABASE_VIEWS} views. Delete one first.`,
        );
      }
      const after = rows.findIndex((row) => row.id === view.after);
      const row = this.#insert(tx, databaseId, rows.length, {
        name: view.name,
        settings: view.settings ?? DEFAULT_VIEW_SETTINGS,
      });
      renumber(tx, placed(rows, row, after < 0 ? rows.length : after + 1));
      return row.id;
    });
  }

  /**
   * Renames view `id`, or keeps new settings in it. Settings this build
   * doesn't know, a newer one's, are kept as they were.
   */
  update(id: string, change: ViewChange, origin?: unknown): DatabaseView {
    const databaseId = this.#databaseOf(id);
    return this.#change(databaseId, origin, (tx) => {
      const before = requireView(tx, id);
      const kept =
        typeof before.settings === 'object' ? { ...before.settings } : {};
      tx.update(views)
        .set({
          name: change.name ?? before.name,
          settings: change.settings
            ? { ...kept, ...change.settings }
            : before.settings,
        })
        .where(eq(views.id, id))
        .run();
      return id;
    });
  }

  /** Copies view `id` right after it. */
  duplicate(id: string, origin?: unknown): DatabaseView {
    const databaseId = this.#databaseOf(id);
    return this.#change(databaseId, origin, (tx) => {
      const source = requireView(tx, id);
      const rows = rowsOf(tx, databaseId);
      if (rows.length >= MAX_DATABASE_VIEWS) {
        throw new PageError(
          `A database keeps ${MAX_DATABASE_VIEWS} views. Delete one first.`,
        );
      }
      const row = this.#insert(tx, databaseId, rows.length, {
        name: copyName(source.name, rows),
        settings: readViewSettings(source.settings),
      });
      const at = rows.findIndex((r) => r.id === id);
      renumber(tx, placed(rows, row, at + 1));
      return row.id;
    });
  }

  /** Moves view `id` to place `to`; answers with the new order. */
  move(id: string, to: number, origin?: unknown): DatabaseView[] {
    const databaseId = this.#databaseOf(id);
    this.#changeList(databaseId, origin, (tx) => {
      const rows = rowsOf(tx, databaseId);
      const row = rows.find((r) => r.id === id);
      if (row) renumber(tx, placed(rows, row, to));
    });
    return this.#listOf(databaseId);
  }

  /** Deletes view `id`; answers with it and its place, for Undo. */
  delete(id: string, origin?: unknown): DatabaseViewSnapshot {
    const databaseId = this.#databaseOf(id);
    return this.#changeList(databaseId, origin, (tx) => {
      const rows = rowsOf(tx, databaseId);
      const position = rows.findIndex((r) => r.id === id);
      const row = rows[position];
      if (!row) throw new PageError('That view is gone.');
      if (rows.length === 1) {
        throw new PageError(
          'A database keeps at least one view. Add another first.',
        );
      }
      tx.delete(views).where(eq(views.id, id)).run();
      renumber(
        tx,
        rows.filter((r) => r.id !== id),
      );
      return { view: toView(row), position };
    });
  }

  /** Puts a deleted view back where it stood, under its own id. */
  restore(snapshot: DatabaseViewSnapshot, origin?: unknown): DatabaseView {
    const { view, position } = snapshot;
    return this.#change(view.databaseId, origin, (tx) => {
      requireDatabase(tx, view.databaseId);
      const rows = rowsOf(tx, view.databaseId);
      if (rows.some((row) => row.id === view.id)) {
        throw new PageError('That view is back already.');
      }
      if (rows.length >= MAX_DATABASE_VIEWS) {
        throw new PageError(
          `A database keeps ${MAX_DATABASE_VIEWS} views. Delete one first.`,
        );
      }
      const row: ViewRow = {
        id: view.id,
        projectId: null,
        databaseId: view.databaseId,
        name: view.name,
        settings: view.settings,
        position: rows.length,
        createdAt: now(),
      };
      tx.insert(views).values(row).run();
      renumber(tx, placed(rows, row, position));
      return view.id;
    });
  }

  /** Database `databaseId`'s views, its first made if it has none. */
  #ensure(tx: Tx, databaseId: string): ViewRow[] {
    const found = rowsOf(tx, databaseId);
    if (found.length > 0) return found;
    return [
      this.#insert(tx, databaseId, 0, {
        name: FIRST_VIEW_NAME,
        settings: DEFAULT_VIEW_SETTINGS,
      }),
    ];
  }

  #insert(
    tx: Tx,
    databaseId: string,
    position: number,
    view: { name: string; settings: DatabaseViewSettings },
  ): ViewRow {
    const row: ViewRow = {
      id: randomUUID(),
      projectId: null,
      databaseId,
      name: view.name,
      settings: view.settings,
      position,
      createdAt: now(),
    };
    tx.insert(views).values(row).run();
    return row;
  }

  #databaseOf(id: string): string {
    const row = this.#db.transaction((tx) => requireView(tx, id));
    return row.databaseId ?? '';
  }

  #listOf(databaseId: string): DatabaseView[] {
    return rowsOf(this.#db, databaseId).map(toView);
  }

  /**
   * Runs `work` in a transaction, then tells listeners the database's
   * views, and answers with the view whose id `work` returns.
   */
  #change(
    databaseId: string,
    origin: unknown,
    work: (tx: Tx) => string,
  ): DatabaseView {
    const id = this.#db.transaction((tx) => work(tx));
    const list = this.#listOf(databaseId);
    this.#changed({ databaseId, views: list, origin });
    const view = list.find((v) => v.id === id);
    if (!view) throw new PageError('That view is gone.');
    return view;
  }

  /** Runs `work` in a transaction, then tells listeners the views. */
  #changeList<T>(databaseId: string, origin: unknown, work: (tx: Tx) => T): T {
    const answer = this.#db.transaction((tx) => work(tx));
    this.#changed({ databaseId, views: this.#listOf(databaseId), origin });
    return answer;
  }
}
