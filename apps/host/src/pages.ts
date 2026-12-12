import {
  type Page,
  type PageRef,
  type PageVersion,
  type PageVersionAuthor,
} from '@ariadne/contracts';
import { and, asc, eq, inArray } from 'drizzle-orm';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import { noteAuthors } from './databases/authors.ts';
import {
  restoreRowValues,
  rowVersionValues,
} from './databases/row-versions.ts';
import { rowIdsOf } from './databases/row-text.ts';
import { DatabaseStore } from './databases/store.ts';
import { pageDocs, pages, projects } from './db/schema.ts';
import type { ListChanges } from './list-changes.ts';
import { authorOf } from './origins.ts';
import { pageListChanges } from './page-changes.ts';
import { PageHistory, putBackContent } from './page-history.ts';
import { linkTargets, PageLinkIndex } from './page-links.ts';
import { endPosition, indexAt, positionAt } from './page-positions.ts';
import {
  live,
  now,
  PageError,
  requireLive,
  siblingsWhere,
  subtree,
  toPage,
  toPages,
  type PageRow,
  type Tx,
} from './page-rows.ts';
import { appendPages, type NewPage } from './page-create.ts';
import { pageCopies } from './page-copy.ts';
import { PageTrash } from './page-trash.ts';
import { PageSearch } from './search.ts';
import type { SearchScope } from './search-scope.ts';

export { PageError } from './page-rows.ts';

/**
 * A change to pages, for telling clients. `origin` is whoever made it (a
 * connection, the AI, an agent), so it is not echoed back to them.
 */
export type PageChange =
  | { kind: 'update'; id: string; update: Uint8Array; origin: unknown }
  | { kind: 'tree'; origin: unknown }
  /** Links to these pages were added or removed. */
  | { kind: 'backlinks'; ids: string[]; origin: unknown }
  /** Pages started or stopped mentioning these tasks. */
  | { kind: 'mentions'; ids: string[]; origin: unknown }
  /** The page has a new saved version. */
  | { kind: 'versions'; id: string; origin?: undefined }
  /** A restore put back row `id`'s values in `database` (#935). */
  | { kind: 'values'; database: string; rows: string[]; origin: unknown };

/** The page tree and page contents, stored in the workspace database. */
export class PageStore {
  #db: WorkspaceDb;
  #search: PageSearch;
  #links: PageLinkIndex;
  #listeners = new Set<(change: PageChange) => void>();
  /** Which pages each tree change touched, for `pages.changed`. */
  readonly changes: ListChanges<Page>;

  /** Calls `listener` after every committed change. Returns an unsubscribe. */
  onChange(listener: (change: PageChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Changes held back by `hold`, sent once its work commits. */
  #held: PageChange[] | undefined;

  /**
   * Runs `work` and sends the changes it makes only once it returns, so
   * listeners never hear of changes an outer transaction rolls back. Repeated
   * list changes are sent once.
   */
  hold<T>(work: () => T): T {
    if (this.#held) return work();
    const held: PageChange[] = [];
    this.#held = held;
    let result: T;
    try {
      result = work();
    } finally {
      this.#held = undefined;
    }
    const seen = new Set<string>();
    for (const change of held) {
      if (change.kind !== 'tree') this.#emit(change);
      else if (!seen.has(change.kind)) {
        seen.add(change.kind);
        this.#emit(change);
      }
    }
    return result;
  }

  #emit(change: PageChange): void {
    if (this.#held) {
      this.#held.push(change);
      return;
    }
    for (const listener of this.#listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[host] page change listener failed', error);
      }
    }
  }

  #history: PageHistory;
  /** `versionPauseMs` is how long editing must pause before a version is saved. */
  constructor(
    db: WorkspaceDb,
    { versionPauseMs }: { versionPauseMs?: number } = {},
  ) {
    this.#db = db;
    this.databases = new DatabaseStore(db);
    this.changes = pageListChanges(db);
    this.copies = pageCopies(db, this);
    this.#search = new PageSearch(db);
    this.#links = new PageLinkIndex(db);
    this.#history = new PageHistory(db, {
      ...(versionPauseMs === undefined ? {} : { pauseMs: versionPauseMs }),
      load: (id) => this.#state(id),
      saved: (id) => this.#emit({ kind: 'versions', id }),
      rowValues: rowVersionValues,
    });
    this.trash = new PageTrash({
      db,
      changed: (origin) => this.#emit({ kind: 'tree', origin }),
      forget: (ids) => ids.forEach((id) => this.#history.forget(id)),
    });
  }

  /** Deleted pages, until restored or deleted for good. */
  readonly trash: PageTrash;
  readonly copies: ReturnType<typeof pageCopies>;
  /** Which pages are databases of their subpages. */
  readonly databases: DatabaseStore;

  /** Moves a page and every page inside it to the trash. */
  delete(id: string, origin?: unknown): string[] {
    return this.trash.put(id, origin);
  }

  /**
   * Pages whose title or text contain every word of `query`, best first,
   * kept to `scope` (see `PageSearch.search`).
   */
  search(query: string, { limit = 20, ...scope }: Partial<SearchScope> = {}) {
    return this.#search.search(query, { limit, ...scope });
  }

  /**
   * The pages a page links to, in the order the links appear, and the pages
   * that link to it. Deleted pages are left out.
   */
  links(id: string): { links: PageRef[]; backlinks: PageRef[] } {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, this.load(id));
      const titles = new Map(
        this.#db
          .select({ id: pages.id, title: pages.title })
          .from(pages)
          .where(live)
          .all()
          .map((row) => [row.id, row.title]),
      );
      const links = linkTargets(doc).flatMap((target) => {
        const title = titles.get(target);
        return title === undefined ? [] : [{ id: target, title }];
      });
      return { links, backlinks: this.#links.backlinks(id) };
    } finally {
      doc.destroy();
    }
  }

  /** Pages that mention task `id` with a chip, by title. */
  taskMentions(id: string): PageRef[] {
    return this.#links.mentions(id);
  }

  /** Every page in the tree, without those in the trash. */
  list(): Page[] {
    const rows = this.#db
      .select()
      .from(pages)
      .where(live)
      .orderBy(asc(pages.parentId), asc(pages.position))
      .all();
    return toPages(this.#db, rows);
  }

  /**
   * Adds a page at the end of `parentId`'s children, or at the end of the
   * top-level pages of `projectId`. A page inside another joins its project.
   */
  create(
    parentId: string | null,
    title: string,
    origin?: unknown,
    projectId: string | null = null,
  ): Page {
    const page = this.#db.transaction((tx) => {
      const project =
        parentId !== null ? requireLive(tx, parentId).projectId : projectId;
      if (parentId === null) this.#requireProject(project, tx);
      const append = appendPages(
        tx,
        { parentId, projectId: project },
        authorOf(origin),
      );
      return append({ title });
    });
    this.#emit({ kind: 'tree', origin });
    return page;
  }

  /** Adds children in order, all or none, with one tree change. */
  createChildren(
    parentId: string,
    children: readonly NewPage[],
    origin: unknown,
  ): string[] {
    if (children.length === 0) return [];
    const ids = this.#db.transaction((tx) => {
      const { projectId } = requireLive(tx, parentId);
      const append = appendPages(tx, { parentId, projectId }, authorOf(origin));
      return children.map((child) => append(child).id);
    });
    this.#emit({ kind: 'tree', origin });
    return ids;
  }

  rename(id: string, title: string, origin?: unknown): Page {
    return this.#set(id, { title }, origin);
  }

  /** Gives a page an icon (usually one emoji), or takes it away with `''`. */
  setIcon(id: string, icon: string, origin?: unknown): Page {
    return this.#set(id, { icon: icon.trim() }, origin);
  }

  /** Marks a page as a template, or makes it an ordinary page again. */
  setTemplate(id: string, isTemplate: boolean, origin?: unknown): Page {
    return this.#set(id, { isTemplate }, origin);
  }

  /**
   * Makes a page a database whose rows are its subpages, or an ordinary page
   * again (see `DatabaseStore`).
   */
  setDatabase(id: string, isDatabase: boolean, origin?: unknown): Page {
    const { row, changed } = this.#db.transaction((tx) => {
      const before = requireLive(tx, id);
      if (!this.databases.set(tx, id, isDatabase, now())) {
        return { row: before, changed: false };
      }
      // Its subpages' values are found by search only while they are rows.
      this.#search.indexProperties(rowIdsOf(tx, id));
      const [after] = tx
        .update(pages)
        .set({ updatedAt: now() })
        .where(eq(pages.id, id))
        .returning()
        .all();
      return { row: after ?? before, changed: true };
    });
    if (changed) this.#emit({ kind: 'tree', origin });
    return toPage(row, isDatabase);
  }

  /** Changes fields of a live page that only the tree shows. */
  #set(
    id: string,
    fields: Partial<Pick<PageRow, 'title' | 'icon' | 'isTemplate'>>,
    origin: unknown,
  ): Page {
    const row = this.#db.transaction((tx) => {
      const [updated] = tx
        .update(pages)
        .set({ ...fields, updatedAt: now() })
        .where(and(eq(pages.id, id), live))
        .returning()
        .all();
      if (!updated) throw new PageError('Page not found');
      noteAuthors(tx, [id], authorOf(origin));
      return updated;
    });
    this.#emit({ kind: 'tree', origin });
    return toPage(row, this.databases.is(id));
  }

  /**
   * Moves a page to `index` among the children of `parentId`, or among the
   * top-level pages of a project. It takes a position between its new
   * neighbours, so usually no other page changes. At the top level,
   * `projectId` picks the project (left out, the page keeps its own); inside
   * another page it takes that page's. Pages inside it move to the same
   * project. Returns every page that changed: none when it is already there.
   */
  move(
    id: string,
    parentId: string | null,
    index: number,
    origin?: unknown,
    projectId?: string | null,
  ): Page[] {
    const moved = this.#db.transaction((tx) => {
      const page = requireLive(tx, id);
      let project: string | null;
      if (parentId !== null) {
        project = requireLive(tx, parentId).projectId;
        // Refuse to move a page under itself or one of its descendants.
        for (let at: string | null = parentId; at !== null;) {
          if (at === id) throw new PageError('Cannot move a page into itself');
          at = requireLive(tx, at).parentId;
        }
      } else {
        project = projectId === undefined ? page.projectId : projectId;
        this.#requireProject(project, tx);
      }

      const changed = new Map<string, PageRow>();
      const stays = page.parentId === parentId && page.projectId === project;
      const position = positionAt(tx, changed, {
        at: { parentId, projectId: project },
        id,
        index,
        current: stays ? page.position : undefined,
      });
      if (position === undefined) return [];
      const updatedAt = now();
      tx.update(pages)
        .set({ parentId, projectId: project, position, updatedAt })
        .where(eq(pages.id, id))
        .run();
      if (page.parentId !== parentId) this.#search.indexProperties([id]);
      changed.set(id, {
        ...page,
        parentId,
        projectId: project,
        position,
        updatedAt,
      });
      const inside =
        page.projectId === project
          ? []
          : subtree(
              id,
              tx
                .select({ id: pages.id, parentId: pages.parentId })
                .from(pages)
                .all(),
            ).slice(1);
      if (inside.length > 0) {
        // Everything inside the page goes with it.
        tx.update(pages)
          .set({ projectId: project, updatedAt })
          .where(inArray(pages.id, inside))
          .run();
        for (const row of tx
          .select()
          .from(pages)
          .where(inArray(pages.id, inside))
          .all()) {
          changed.set(row.id, row);
        }
      }
      return toPages(tx, [...changed.values()]);
    });
    if (moved.length > 0) this.#emit({ kind: 'tree', origin });
    return moved;
  }

  /**
   * Takes every page out of a project that is being deleted, inside the
   * caller's transaction. Its top-level pages go to the end of those in no
   * project, in their order.
   */
  releaseProject(projectId: string, tx: Tx, origin?: unknown): void {
    const roots = tx
      .select()
      .from(pages)
      .where(siblingsWhere(null, projectId))
      .orderBy(asc(pages.position))
      .all();
    const updatedAt = now();
    for (const row of roots) {
      const position = endPosition(tx, { parentId: null, projectId: null });
      tx.update(pages)
        .set({ position, projectId: null, updatedAt })
        .where(eq(pages.id, row.id))
        .run();
    }
    // Pages in the trash follow them, so a restore puts them there too. A
    // trashed page's position is its index among its siblings.
    let index = indexAt(tx, { parentId: null, projectId: null });
    for (const row of this.trash.roots(tx, projectId)) {
      tx.update(pages)
        .set({ position: index++, projectId: null, updatedAt })
        .where(eq(pages.id, row.id))
        .run();
    }
    tx.update(pages)
      .set({ projectId: null, updatedAt })
      .where(eq(pages.projectId, projectId))
      .run();
    this.#emit({ kind: 'tree', origin });
  }

  /** The page's merged Yjs state. Pages in the trash count as missing. */
  load(id: string): Uint8Array {
    requireLive(this.#db, id);
    const state = this.#state(id);
    if (!state) throw new PageError('Page not found');
    return state;
  }

  #state(id: string): Uint8Array | undefined {
    const doc = this.#db
      .select({ state: pageDocs.state })
      .from(pageDocs)
      .where(eq(pageDocs.pageId, id))
      .get();
    return doc && new Uint8Array(doc.state);
  }

  /**
   * Merges an update from an editor into the stored state. A page in the
   * trash still takes it, so a window's last edits are kept if it comes back.
   */
  applyUpdate(id: string, update: Uint8Array, origin?: unknown): string {
    return this.#change(id, origin, (doc) => {
      try {
        Y.applyUpdate(doc, update);
      } catch {
        throw new PageError('Not a valid Yjs update');
      }
      return { update };
    }).updatedAt;
  }

  /** The page's saved versions, newest first. */
  history(id: string): PageVersion[] {
    requireLive(this.#db, id);
    return this.#history.list(id);
  }

  /** The page now as a saved version (`PageHistory.keep`), to open later. */
  keepVersion(id: string): PageVersion | undefined {
    return this.#history.keep(id);
  }

  /** One saved version's Yjs state. */
  version(id: string, versionId: number): Uint8Array {
    requireLive(this.#db, id);
    const version = this.#history.get(id, versionId);
    if (!version) throw new PageError('Version not found');
    return new Uint8Array(version.state);
  }

  /**
   * Puts a version's content back, as a new change on top of the current
   * content, and saves the result as a version of its own. Changes not yet
   * in a version are saved first, so a restore can itself be undone.
   */
  restore(
    id: string,
    versionId: number,
    origin?: unknown,
  ): { update: Uint8Array; updatedAt: string } {
    let changed = new Map<string, string[]>();
    const restored = this.#change(
      id,
      origin,
      (doc, tx) => {
        const version = this.#history.get(id, versionId, tx);
        if (!version) throw new PageError('Version not found');
        const before = Y.encodeStateVector(doc);
        putBackContent(doc, new Uint8Array(version.state));
        if (version.properties) {
          changed = restoreRowValues(tx, id, version.properties, origin);
        }
        return {
          update: Y.encodeStateAsUpdate(doc, before),
          restoredFrom: version.createdAt,
        };
      },
      true,
    );
    for (const [database, rows] of changed) {
      this.#emit({ kind: 'values', database, rows, origin });
    }
    return restored;
  }

  /** Keeps a row's history when its values change, as its text's (#935). */
  readonly rowHistory = {
    before: (tx: Tx, id: string, author: PageVersionAuthor): boolean =>
      this.#history.beforeValues(tx, id, author),
    after: (id: string, author: PageVersionAuthor, versioned: boolean) => {
      this.#history.after(id, author);
      if (versioned) this.#emit({ kind: 'versions', id });
    },
  };

  /** Stores rows' property text for search (#935). */
  indexRows(ids: readonly string[]): void {
    this.#search.indexProperties(ids);
  }

  /** Saves versions of pages still being edited, such as when the host stops. */
  flushHistory(): void {
    this.#history.flush();
  }

  /**
   * Runs `edit` on the page's document in one transaction, stores the
   * result, keeps the page's history and tells listeners. `edit` returns the
   * update it made, and for a restore the time of the version it restored.
   */
  #change(
    id: string,
    origin: unknown,
    edit: (doc: Y.Doc, tx: Tx) => { update: Uint8Array; restoredFrom?: string },
    restore = false,
  ): { update: Uint8Array; updatedAt: string } {
    const author = authorOf(origin);
    const result = this.#db.transaction((tx) => {
      const stored = tx
        .select({ state: pageDocs.state })
        .from(pageDocs)
        .where(eq(pageDocs.pageId, id))
        .get();
      if (!stored) throw new PageError('Page not found');
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, new Uint8Array(stored.state));
        // A version of the page as it was, when someone else changes it now.
        // A restore replaces everything, so it keeps whatever is pending,
        // the same person's edits too.
        const before = this.#history.before(tx, id, doc, author, restore);
        const { update, restoredFrom } = edit(doc, tx);
        const updatedAt = now();
        tx.update(pageDocs)
          .set({ state: Buffer.from(Y.encodeStateAsUpdate(doc)) })
          .where(eq(pageDocs.pageId, id))
          .run();
        tx.update(pages).set({ updatedAt }).where(eq(pages.id, id)).run();
        noteAuthors(tx, [id], author);
        this.#search.indexBody(id, doc);
        const linked = this.#links.index(id, doc);
        const restoring = restoredFrom !== undefined;
        // A restore is a version of its own right away.
        if (restoring) this.#history.save(tx, id, doc, author, restoredFrom);
        const versioned = before || restoring;
        return { update, updatedAt, linked, versioned, restoring };
      } finally {
        doc.destroy();
      }
    });
    const { update, updatedAt, linked, versioned, restoring } = result;
    // Only now that the change is stored: a rollback keeps what was pending.
    if (restoring) this.#history.forget(id);
    else this.#history.after(id, author);
    this.#emit({ kind: 'update', id, update, origin });
    if (linked.pages.length > 0) {
      this.#emit({ kind: 'backlinks', ids: linked.pages, origin });
    }
    if (linked.tasks.length > 0) {
      this.#emit({ kind: 'mentions', ids: linked.tasks, origin });
    }
    if (versioned) this.#emit({ kind: 'versions', id });
    return { update, updatedAt };
  }

  /** Throws unless project `id` exists; null (no project) always does. */
  #requireProject(id: string | null, tx: Pick<WorkspaceDb, 'select'>): void {
    if (id === null) return;
    const row = tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, id))
      .get();
    if (!row) throw new PageError('Project not found');
  }
}
