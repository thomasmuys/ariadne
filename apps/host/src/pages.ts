import {
  PAGE_CONTENT_FIELD,
  type Page,
  type PageRef,
  type PageVersion,
} from '@ariadne/contracts';
import { asc, eq, isNull, max } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import { pageDocs, pages } from './db/schema.ts';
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
    updatedAt: row.updatedAt,
  };
}

const now = () => new Date().toISOString();
const parentIs = (parentId: string | null) =>
  parentId === null ? isNull(pages.parentId) : eq(pages.parentId, parentId);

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

  /** Pages whose title or text contain every word of `query`, best first. */
  search(query: string, limit = 20) {
    return this.#search.search(query, limit);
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

  create(parentId: string | null, title: string, origin?: unknown): Page {
    const page = this.#db.transaction((tx) => {
      if (parentId !== null) this.#require(parentId, tx);
      const last = tx
        .select({ value: max(pages.position) })
        .from(pages)
        .where(parentIs(parentId))
        .get();
      const row: PageRow = {
        id: randomUUID(),
        parentId,
        title,
        position: (last?.value ?? -1) + 1,
        isTemplate: false,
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
   * Moves a page to `index` among the children of `parentId`, renumbering
   * both the old and the new siblings. Returns every page whose position or
   * parent changed.
   */
  move(
    id: string,
    parentId: string | null,
    index: number,
    origin?: unknown,
  ): Page[] {
    const moved = this.#db.transaction((tx) => {
      const page = this.#require(id, tx);
      if (parentId !== null) {
        this.#require(parentId, tx);
        // Refuse to move a page under itself or one of its descendants.
        for (let at: string | null = parentId; at !== null;) {
          if (at === id) throw new PageError('Cannot move a page into itself');
          at = this.#require(at, tx).parentId;
        }
      }

      const siblings = (parent: string | null) =>
        tx
          .select()
          .from(pages)
          .where(parentIs(parent))
          .orderBy(asc(pages.position))
          .all()
          .filter((row) => row.id !== id);

      const target = siblings(parentId);
      const at = Math.min(index, target.length);
      target.splice(at, 0, { ...page, parentId });

      const changed = new Map<string, PageRow>();
      const renumber = (rows: PageRow[], parent: string | null) => {
        rows.forEach((row, position) => {
          if (
            row.position !== position ||
            row.parentId !== parent ||
            row.id === id
          ) {
            const updated = {
              ...row,
              parentId: parent,
              position,
              updatedAt: now(),
            };
            tx.update(pages)
              .set({
                parentId: parent,
                position,
                updatedAt: updated.updatedAt,
              })
              .where(eq(pages.id, row.id))
              .run();
            changed.set(row.id, updated);
          }
        });
      };
      if (page.parentId !== parentId)
        renumber(siblings(page.parentId), page.parentId);
      renumber(target, parentId);
      return [...changed.values()].map(toPage);
    });
    this.#emit({ kind: 'tree', origin });
    return moved;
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
        .where(parentIs(page.parentId))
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

  #require(id: string, tx: Pick<WorkspaceDb, 'select'> = this.#db): PageRow {
    const row = tx.select().from(pages).where(eq(pages.id, id)).get();
    if (!row) throw new PageError('Page not found');
    return row;
  }
}
