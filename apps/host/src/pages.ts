import {
  PAGE_CONTENT_FIELD,
  type Page,
  type PageRef,
  type PageVersion,
} from '@ariadne/contracts';
import { and, asc, eq, isNull, max, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import { pageDocs, pages, projects } from './db/schema.ts';
import { authorOf } from './origins.ts';
import { PageHistory } from './page-history.ts';
import { RpcError } from './rpc.ts';
import { linkTargets, PageLinkIndex, type IndexChange } from './page-links.ts';
import { PageSearch } from './search.ts';

/** A request the client got wrong, such as a missing page or a cycle. */
export class PageError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

type PageRow = typeof pages.$inferSelect;
type Tx = Pick<WorkspaceDb, 'select' | 'insert' | 'update' | 'delete'>;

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
  | { kind: 'versions'; id: string; origin?: undefined };

function toPage(row: PageRow): Page {
  return {
    id: row.id,
    parentId: row.parentId,
    title: row.title,
    position: row.position,
    isTemplate: row.isTemplate,
    projectId: row.projectId,
    updatedAt: row.updatedAt,
  };
}

const now = () => new Date().toISOString();
/**
 * The pages a page is ordered among: the children of its parent, or at the
 * top level, the top-level pages of the same project.
 */
const siblingsWhere = (
  parentId: string | null,
  projectId: string | null,
): SQL | undefined =>
  parentId !== null
    ? eq(pages.parentId, parentId)
    : and(
        isNull(pages.parentId),
        projectId === null
          ? isNull(pages.projectId)
          : eq(pages.projectId, projectId),
      );

/** The page tree and page contents, stored in the workspace database. */
export class PageStore {
  #db: WorkspaceDb;
  #search: PageSearch;
  #links: PageLinkIndex;
  #listeners = new Set<(change: PageChange) => void>();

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
    this.#search = new PageSearch(db);
    this.#links = new PageLinkIndex(db);
    this.#history = new PageHistory(db, {
      ...(versionPauseMs === undefined ? {} : { pauseMs: versionPauseMs }),
      load: (id) => this.#state(id),
      saved: (id) => this.#emit({ kind: 'versions', id }),
    });
  }

  /**
   * Pages whose title or text contain every word of `query`, best first.
   * With `projectId`, only that project's pages.
   */
  search(query: string, limit = 20, projectId?: string) {
    return this.#search.search(query, limit, projectId);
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

  list(): Page[] {
    return this.#db
      .select()
      .from(pages)
      .orderBy(asc(pages.parentId), asc(pages.position))
      .all()
      .map(toPage);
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
        parentId !== null ? this.#require(parentId, tx).projectId : projectId;
      if (parentId === null) this.#requireProject(project, tx);
      const last = tx
        .select({ value: max(pages.position) })
        .from(pages)
        .where(siblingsWhere(parentId, project))
        .get();
      const row: PageRow = {
        id: randomUUID(),
        parentId,
        title,
        position: (last?.value ?? -1) + 1,
        isTemplate: false,
        projectId: project,
        createdAt: now(),
        updatedAt: now(),
      };
      tx.insert(pages).values(row).run();
      tx.insert(pageDocs)
        .values({
          pageId: row.id,
          state: Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())),
        })
        .run();
      return toPage(row);
    });
    this.#emit({ kind: 'tree', origin });
    return page;
  }

  rename(id: string, title: string, origin?: unknown): Page {
    const row = this.#db
      .update(pages)
      .set({ title, updatedAt: now() })
      .where(eq(pages.id, id))
      .returning()
      .get();
    if (!row) throw new PageError('Page not found');
    this.#emit({ kind: 'tree', origin });
    return toPage(row);
  }

  /** Marks a page as a template, or makes it an ordinary page again. */
  setTemplate(id: string, isTemplate: boolean, origin?: unknown): Page {
    const row = this.#db
      .update(pages)
      .set({ isTemplate, updatedAt: now() })
      .where(eq(pages.id, id))
      .returning()
      .get();
    if (!row) throw new PageError('Page not found');
    this.#emit({ kind: 'tree', origin });
    return toPage(row);
  }

  /**
   * Moves a page to `index` among the children of `parentId`, or among the
   * top-level pages of a project, renumbering both the old and the new
   * siblings. At the top level, `projectId` picks the project (left out, the
   * page keeps its own); inside another page it takes that page's. Pages
   * inside it move to the same project. Returns every page that changed.
   */
  move(
    id: string,
    parentId: string | null,
    index: number,
    origin?: unknown,
    projectId?: string | null,
  ): Page[] {
    const moved = this.#db.transaction((tx) => {
      const page = this.#require(id, tx);
      let project: string | null;
      if (parentId !== null) {
        project = this.#require(parentId, tx).projectId;
        // Refuse to move a page under itself or one of its descendants.
        for (let at: string | null = parentId; at !== null;) {
          if (at === id) throw new PageError('Cannot move a page into itself');
          at = this.#require(at, tx).parentId;
        }
      } else {
        project = projectId === undefined ? page.projectId : projectId;
        this.#requireProject(project, tx);
      }

      const siblings = (parent: string | null, inProject: string | null) =>
        tx
          .select()
          .from(pages)
          .where(siblingsWhere(parent, inProject))
          .orderBy(asc(pages.position))
          .all()
          .filter((row) => row.id !== id);

      const target = siblings(parentId, project);
      const at = Math.min(index, target.length);
      target.splice(at, 0, { ...page, parentId, projectId: project });

      const changed = new Map<string, PageRow>();
      const renumber = (
        rows: PageRow[],
        parent: string | null,
        inProject: string | null,
      ) => {
        rows.forEach((row, position) => {
          if (
            row.position !== position ||
            row.parentId !== parent ||
            row.id === id
          ) {
            const updated = {
              ...row,
              parentId: parent,
              projectId: inProject,
              position,
              updatedAt: now(),
            };
            tx.update(pages)
              .set({
                parentId: parent,
                projectId: inProject,
                position,
                updatedAt: updated.updatedAt,
              })
              .where(eq(pages.id, row.id))
              .run();
            changed.set(row.id, updated);
          }
        });
      };
      if (page.parentId !== parentId || page.projectId !== project)
        renumber(
          siblings(page.parentId, page.projectId),
          page.parentId,
          page.projectId,
        );
      renumber(target, parentId, project);
      if (page.projectId !== project) {
        // Everything inside the page goes with it.
        const all = tx.select().from(pages).all();
        const inside = [id];
        for (let i = 0; i < inside.length; i++) {
          for (const row of all) {
            if (row.parentId !== inside[i]) continue;
            inside.push(row.id);
            const updated = { ...row, projectId: project, updatedAt: now() };
            tx.update(pages)
              .set({ projectId: project, updatedAt: updated.updatedAt })
              .where(eq(pages.id, row.id))
              .run();
            changed.set(row.id, updated);
          }
        }
      }
      return [...changed.values()].map(toPage);
    });
    this.#emit({ kind: 'tree', origin });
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
    const last = tx
      .select({ value: max(pages.position) })
      .from(pages)
      .where(siblingsWhere(null, null))
      .get();
    let position = (last?.value ?? -1) + 1;
    const updatedAt = now();
    for (const row of roots) {
      tx.update(pages)
        .set({ position: position++, projectId: null, updatedAt })
        .where(eq(pages.id, row.id))
        .run();
    }
    tx.update(pages)
      .set({ projectId: null, updatedAt })
      .where(eq(pages.projectId, projectId))
      .run();
    this.#emit({ kind: 'tree', origin });
  }

  /** Deletes a page and its descendants. Returns the ids removed. */
  delete(id: string, origin?: unknown): string[] {
    const deleted = this.#db.transaction((tx) => {
      const page = this.#require(id, tx);
      const all = tx
        .select({ id: pages.id, parentId: pages.parentId })
        .from(pages)
        .all();
      const deleted = [id];
      for (let i = 0; i < deleted.length; i++) {
        for (const row of all) {
          if (row.parentId === deleted[i]) deleted.push(row.id);
        }
      }
      // Foreign keys cascade to children and documents.
      tx.delete(pages).where(eq(pages.id, id)).run();
      // Close the gap among the remaining siblings.
      tx.select()
        .from(pages)
        .where(siblingsWhere(page.parentId, page.projectId))
        .orderBy(asc(pages.position))
        .all()
        .forEach((row, position) => {
          if (row.position !== position) {
            tx.update(pages)
              .set({ position, updatedAt: now() })
              .where(eq(pages.id, row.id))
              .run();
          }
        });
      return deleted;
    });
    for (const gone of deleted) this.#history.forget(gone);
    this.#emit({ kind: 'tree', origin });
    return deleted;
  }

  /** The page's merged Yjs state. */
  load(id: string): Uint8Array {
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

  /** Merges an update from an editor into the stored state. */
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
    this.#require(id);
    return this.#history.list(id);
  }

  /** One saved version's Yjs state. */
  version(id: string, versionId: number): Uint8Array {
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
    return this.#change(
      id,
      origin,
      (doc, tx) => {
        const version = this.#history.get(id, versionId, tx);
        if (!version) throw new PageError('Version not found');
        const old = new Y.Doc();
        try {
          Y.applyUpdate(old, new Uint8Array(version.state));
          const before = Y.encodeStateVector(doc);
          const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
          doc.transact(() => {
            content.delete(0, content.length);
            content.insert(
              0,
              old
                .getXmlFragment(PAGE_CONTENT_FIELD)
                .toArray()
                .map((node) => node.clone() as Y.XmlElement | Y.XmlText),
            );
          });
          return {
            update: Y.encodeStateAsUpdate(doc, before),
            restoredFrom: version.createdAt,
          };
        } finally {
          old.destroy();
        }
      },
      true,
    );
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
    edit: (
      doc: Y.Doc,
      tx: Pick<WorkspaceDb, 'select'>,
    ) => { update: Uint8Array; restoredFrom?: string },
    restore = false,
  ): { update: Uint8Array; updatedAt: string } {
    const author = authorOf(origin);
    let linked: IndexChange = { pages: [], tasks: [] };
    let versioned = false;
    let restoring = false;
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
        this.#search.indexBody(id, doc);
        linked = this.#links.index(id, doc);
        if (restoredFrom !== undefined) {
          // A restore is a version of its own right away.
          this.#history.save(tx, id, doc, author, restoredFrom);
          restoring = true;
        }
        versioned = before || restoring;
        return { update, updatedAt };
      } finally {
        doc.destroy();
      }
    });
    // Only now that the change is stored: a rollback keeps what was pending.
    if (restoring) this.#history.forget(id);
    else this.#history.after(id, author);
    this.#emit({ kind: 'update', id, update: result.update, origin });
    if (linked.pages.length > 0) {
      this.#emit({ kind: 'backlinks', ids: linked.pages, origin });
    }
    if (linked.tasks.length > 0) {
      this.#emit({ kind: 'mentions', ids: linked.tasks, origin });
    }
    if (versioned) this.#emit({ kind: 'versions', id });
    return result;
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

  #require(id: string, tx: Pick<WorkspaceDb, 'select'> = this.#db): PageRow {
    const row = tx.select().from(pages).where(eq(pages.id, id)).get();
    if (!row) throw new PageError('Page not found');
    return row;
  }
}
