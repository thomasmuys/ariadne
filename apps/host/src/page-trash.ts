import { TRASH_DAYS, type Page, type TrashedPage } from '@ariadne/contracts';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  type SQL,
} from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import { purgeHourly, trashCutoff } from './trash-purge.ts';
import { pages } from './db/schema.ts';
import { indexAt, positionAt } from './page-positions.ts';
import {
  live,
  now,
  PageError,
  requireLive,
  subtree,
  toPage,
  type PageRow,
  type Tx,
} from './page-rows.ts';

type Select = Pick<WorkspaceDb, 'select'>;

export interface PageTrashOptions {
  db: WorkspaceDb;
  /** Tells listeners the tree or the trash changed. */
  changed: (origin: unknown) => void;
  /** Drops what the page store keeps in memory for pages deleted for good. */
  forget: (ids: readonly string[]) => void;
}

/**
 * The trash: deleted pages and the pages inside them, kept with their
 * content and history until restored or deleted for good (by the user, or
 * after TRASH_DAYS). The page that was trashed itself has no parent while
 * here and keeps the old one in `trashedParentId`, so deleting that parent
 * for good never takes it along; pages inside it keep theirs.
 */
export class PageTrash {
  #db: WorkspaceDb;
  #changed: PageTrashOptions['changed'];
  #forget: PageTrashOptions['forget'];

  constructor({ db, changed, forget }: PageTrashOptions) {
    this.#db = db;
    this.#changed = changed;
    this.#forget = forget;
  }

  /**
   * Moves a page and every page inside it to the trash. The page keeps its
   * project, position and the parent it had, to go back there on restore.
   * Returns the ids that left the tree.
   */
  put(id: string, origin?: unknown): string[] {
    const trashed = this.#db.transaction((tx) => {
      const page = requireLive(tx, id);
      const ids = subtree(
        id,
        tx
          .select({ id: pages.id, parentId: pages.parentId })
          .from(pages)
          .where(live)
          .all(),
      );
      const trashedAt = now();
      tx.update(pages).set({ trashedAt }).where(inArray(pages.id, ids)).run();
      // Its index among its siblings, since their positions may shift
      // before it comes back.
      const position = indexAt(tx, page, {
        id,
        position: page.position,
      });
      tx.update(pages)
        .set({ parentId: null, trashedParentId: page.parentId, position })
        .where(eq(pages.id, id))
        .run();
      return ids;
    });
    this.#changed(origin);
    return trashed;
  }

  /** The pages in the trash, most recently trashed first. */
  list(): TrashedPage[] {
    const rows = this.#db
      .select()
      .from(pages)
      .where(isNotNull(pages.trashedAt))
      .orderBy(desc(pages.trashedAt), asc(pages.title))
      .all();
    // The pages that were trashed themselves: those inside one keep a parent.
    return rows
      .filter((row) => row.parentId === null)
      .map((row) => ({
        id: row.id,
        title: row.title,
        projectId: row.projectId,
        trashedAt: row.trashedAt!,
        subpages: subtree(row.id, rows).length - 1,
      }));
  }

  /**
   * Takes the trashed pages inside any of `parents` that are not among
   * `parents` themselves out of them, as trash entries of their own that
   * restore under the page they were in, so deleting `parents` for good
   * leaves them. Returns their ids. They keep their sort key as `position`
   * rather than an index: that parent is about to go, so they restore at
   * the end of the top level anyway.
   */
  detachFrom(parents: ReadonlySet<string>): string[] {
    const ids = this.#db
      .select({ id: pages.id, parentId: pages.parentId })
      .from(pages)
      .where(isNotNull(pages.trashedAt))
      .all()
      .filter(
        (row) =>
          !parents.has(row.id) &&
          row.parentId !== null &&
          parents.has(row.parentId),
      );
    for (const row of ids) {
      this.#db
        .update(pages)
        .set({ parentId: null, trashedParentId: row.parentId })
        .where(eq(pages.id, row.id))
        .run();
    }
    return ids.map((row) => row.id);
  }

  /**
   * Puts a trashed page and the pages inside it back: under the parent it
   * had at the position it had, or at the end of its project's top level
   * when that parent is gone or in the trash. Returns the restored pages;
   * siblings spread out to make room reach clients through `pages.changed`.
   */
  untrash(id: string, origin?: unknown): Page[] {
    const restored = this.#db.transaction((tx) => {
      const page = this.#trashRoot(id, tx);
      const parent =
        page.trashedParentId === null
          ? undefined
          : tx
              .select()
              .from(pages)
              .where(and(eq(pages.id, page.trashedParentId), live))
              .get();
      const parentId = parent?.id ?? null;
      const projectId = parent ? parent.projectId : page.projectId;
      const lost = page.trashedParentId !== null && !parent;
      const ids = subtree(
        id,
        tx
          .select({ id: pages.id, parentId: pages.parentId })
          .from(pages)
          .where(isNotNull(pages.trashedAt))
          .all(),
      );
      const updatedAt = now();
      tx.update(pages)
        .set({ trashedAt: null, projectId, updatedAt })
        .where(inArray(pages.id, ids))
        .run();
      const position = positionAt(tx, new Map(), {
        at: { parentId, projectId },
        id,
        index: lost ? Infinity : page.position,
      });
      tx.update(pages)
        .set({ parentId, trashedParentId: null, position })
        .where(eq(pages.id, id))
        .run();
      return tx
        .select()
        .from(pages)
        .where(inArray(pages.id, ids))
        .all()
        .map(toPage);
    });
    this.#changed(origin);
    return restored;
  }

  /** Deletes a trashed page and the pages inside it for good. */
  deleteForever(id: string, origin?: unknown): string[] {
    const deleted = this.#db.transaction((tx) => {
      this.#trashRoot(id, tx);
      return this.#purge(tx, [id]);
    });
    this.#gone(deleted, origin);
    return deleted;
  }

  /**
   * Deletes for good the trashed pages `ids` (those the user saw) and the
   * pages inside them. Ids of pages not in the trash (any more) are skipped.
   */
  empty(ids: readonly string[], origin?: unknown): string[] {
    if (ids.length === 0) return [];
    return this.#purgeWhere(inArray(pages.id, [...ids]), origin);
  }

  /**
   * Deletes for good the pages that went to the trash more than `days` days
   * before `at`. Returns the ids deleted.
   */
  purgeExpired(at = new Date(), days = TRASH_DAYS): string[] {
    return this.#purgeWhere(lt(pages.trashedAt, trashCutoff(at, days)));
  }

  #purgeWhere(when: SQL | undefined, origin?: unknown): string[] {
    const deleted = this.#db.transaction((tx) => {
      const roots = tx
        .select({ id: pages.id })
        .from(pages)
        .where(and(isNotNull(pages.trashedAt), isNull(pages.parentId), when))
        .all()
        .map((row) => row.id);
      return this.#purge(tx, roots);
    });
    if (deleted.length > 0) this.#gone(deleted, origin);
    return deleted;
  }

  /** Deletes trashed pages `roots` and the pages inside them. */
  #purge(tx: Tx, roots: string[]): string[] {
    if (roots.length === 0) return [];
    const rows = tx
      .select({ id: pages.id, parentId: pages.parentId })
      .from(pages)
      .where(isNotNull(pages.trashedAt))
      .all();
    const ids = roots.flatMap((root) => subtree(root, rows));
    // Foreign keys cascade to the pages inside, documents, versions and comments.
    tx.delete(pages).where(inArray(pages.id, roots)).run();
    return ids;
  }

  /** Drops what is kept in memory for pages deleted for good. */
  #gone(ids: string[], origin?: unknown): void {
    this.#forget(ids);
    this.#changed(origin);
  }

  /** A page that was trashed itself, not one inside a trashed page. */
  #trashRoot(id: string, tx: Select): PageRow {
    const row = tx.select().from(pages).where(eq(pages.id, id)).get();
    if (!row?.trashedAt) throw new PageError('Page is not in the trash');
    if (row.parentId !== null) {
      throw new PageError('Restore the page it is inside instead');
    }
    return row;
  }

  /**
   * Trashed pages of a project being deleted that go to the top level when
   * restored, in their order. Those trashed from under a parent keep their
   * place there.
   */
  roots(tx: Select, projectId: string): PageRow[] {
    return tx
      .select()
      .from(pages)
      .where(
        and(
          isNull(pages.parentId),
          isNotNull(pages.trashedAt),
          isNull(pages.trashedParentId),
          eq(pages.projectId, projectId),
        ),
      )
      .orderBy(asc(pages.position))
      .all();
  }

  /** Deletes expired pages now and then hourly. Returns a stop function. */
  purgeHourly(): () => void {
    return purgeHourly(() => this.purgeExpired(), 'trashed pages');
  }
}
