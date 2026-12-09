import {
  PAGE_CONTENT_FIELD,
  type PageVersion,
  type PageVersionAuthor,
} from '@ariadne/contracts';
import { and, desc, eq, lt } from 'drizzle-orm';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import { pageVersions } from './db/schema.ts';

/** How long editing must pause before the host saves a version. */
export const VERSION_PAUSE_MS = 60_000;

/** Versions kept per page; older ones are removed. */
export const MAX_VERSIONS = 100;

type Tx = Pick<WorkspaceDb, 'select' | 'insert' | 'delete'>;
type VersionRow = typeof pageVersions.$inferSelect;

function toVersion(
  row: Pick<VersionRow, 'id' | 'createdAt' | 'author' | 'restoredFrom'>,
): PageVersion {
  return {
    id: row.id,
    createdAt: row.createdAt,
    author: row.author,
    restoredFrom: row.restoredFrom,
  };
}

/** Changes made since the last version, and by whom. */
interface Pending {
  author: PageVersionAuthor;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Keeps each page's versions. A version is saved once editing pauses, and
 * before a change by someone else (the AI, an agent) lands on unsaved work,
 * so every AI or agent change can be taken back.
 */
export class PageHistory {
  #db: WorkspaceDb;
  #pauseMs: number;
  #pending = new Map<string, Pending>();
  /** Called with the page id after a version is saved. */
  #saved: (id: string) => void;
  /** Reads a page's stored state, or undefined once it is gone. */
  #load: (id: string) => Uint8Array | undefined;

  constructor(
    db: WorkspaceDb,
    {
      pauseMs = VERSION_PAUSE_MS,
      load,
      saved,
    }: {
      pauseMs?: number;
      load: (id: string) => Uint8Array | undefined;
      saved: (id: string) => void;
    },
  ) {
    this.#db = db;
    this.#pauseMs = pauseMs;
    this.#load = load;
    this.#saved = saved;
  }

  /** Versions of a page, newest first. */
  list(pageId: string): PageVersion[] {
    return this.#db
      .select({
        id: pageVersions.id,
        createdAt: pageVersions.createdAt,
        author: pageVersions.author,
        restoredFrom: pageVersions.restoredFrom,
      })
      .from(pageVersions)
      .where(eq(pageVersions.pageId, pageId))
      .orderBy(desc(pageVersions.id))
      .all()
      .map(toVersion);
  }

  /** One version of a page, or undefined if the page has no such version. */
  get(
    pageId: string,
    versionId: number,
    tx: Pick<WorkspaceDb, 'select'> = this.#db,
  ): VersionRow | undefined {
    return tx
      .select()
      .from(pageVersions)
      .where(
        and(eq(pageVersions.pageId, pageId), eq(pageVersions.id, versionId)),
      )
      .get();
  }

  /**
   * Call inside the transaction that changes a page, with its document as it
   * was before. When the changes not yet in a version were made by someone
   * else (or are left over from before a restart), they are saved first;
   * with `always`, whoever made them. Returns true when a version was saved.
   * What is pending stays until `after` or `forget`, so a transaction that
   * rolls back leaves it as it was.
   */
  before(
    tx: Tx,
    pageId: string,
    doc: Y.Doc,
    author: PageVersionAuthor,
    always = false,
  ): boolean {
    const pending = this.#pending.get(pageId);
    if (!always && pending?.author === author) return false;
    return this.save(tx, pageId, doc, pending?.author ?? 'user');
  }

  /**
   * Call after a change is committed: a version of it is saved once no
   * further change comes for a while.
   */
  after(pageId: string, author: PageVersionAuthor): void {
    const pending = this.#pending.get(pageId);
    if (pending) clearTimeout(pending.timer);
    const timer = setTimeout(() => this.#settle(pageId), this.#pauseMs);
    timer.unref?.();
    this.#pending.set(pageId, { author, timer });
  }

  /**
   * Saves `doc` as a version by `author`, unless it matches the latest one.
   * Returns true if saved.
   */
  save(
    tx: Tx,
    pageId: string,
    doc: Y.Doc,
    author: PageVersionAuthor,
    restoredFrom: string | null = null,
  ): boolean {
    const snapshot = Y.snapshot(doc);
    const latest = tx
      .select({ snapshot: pageVersions.snapshot })
      .from(pageVersions)
      .where(eq(pageVersions.pageId, pageId))
      .orderBy(desc(pageVersions.id))
      .limit(1)
      .get();
    if (
      restoredFrom === null &&
      (latest
        ? Y.equalSnapshots(Y.decodeSnapshot(latest.snapshot), snapshot)
        : isEmpty(doc))
    ) {
      return false;
    }
    tx.insert(pageVersions)
      .values({
        pageId,
        createdAt: new Date().toISOString(),
        author,
        restoredFrom,
        state: Buffer.from(Y.encodeStateAsUpdate(doc)),
        snapshot: Buffer.from(Y.encodeSnapshot(snapshot)),
      })
      .run();
    // Keep the newest MAX_VERSIONS.
    const oldestKept = tx
      .select({ id: pageVersions.id })
      .from(pageVersions)
      .where(eq(pageVersions.pageId, pageId))
      .orderBy(desc(pageVersions.id))
      .limit(1)
      .offset(MAX_VERSIONS - 1)
      .get();
    if (oldestKept) {
      tx.delete(pageVersions)
        .where(
          and(
            eq(pageVersions.pageId, pageId),
            lt(pageVersions.id, oldestKept.id),
          ),
        )
        .run();
    }
    return true;
  }

  /** Saves every pending version now, such as when the host stops. */
  flush(): void {
    for (const pageId of [...this.#pending.keys()]) this.#settle(pageId);
  }

  /** Forgets a page's pending changes: deleted, or just saved as a version. */
  forget(pageId: string): void {
    this.#clear(pageId);
  }

  #clear(pageId: string): void {
    const pending = this.#pending.get(pageId);
    if (pending) clearTimeout(pending.timer);
    this.#pending.delete(pageId);
  }

  #settle(pageId: string): void {
    const pending = this.#pending.get(pageId);
    if (!pending) return;
    this.#clear(pageId);
    let saved: boolean;
    try {
      const state = this.#load(pageId);
      if (!state) return;
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, state);
        saved = this.#db.transaction((tx) =>
          this.save(tx, pageId, doc, pending.author),
        );
      } finally {
        doc.destroy();
      }
    } catch (error) {
      // A closed database during shutdown, for one; the page itself is safe.
      console.error('[host] could not save a page version', error);
      return;
    }
    if (saved) this.#saved(pageId);
  }
}

/** True for a page with no content at all, as a new page starts. */
function isEmpty(doc: Y.Doc): boolean {
  return doc.getXmlFragment(PAGE_CONTENT_FIELD).length === 0;
}
