import {
  PAGE_CONTENT_FIELD,
  type PageVersion,
  type PageVersionAuthor,
  type RowValues,
} from '@ariadne/contracts';
import { and, desc, eq, lt } from 'drizzle-orm';
import * as Y from 'yjs';
import { sameRowValues } from './databases/row-versions.ts';
import type { WorkspaceDb } from './db/index.ts';
import { pageVersions } from './db/schema.ts';

/** How long editing must pause before the host saves a version. */
export const VERSION_PAUSE_MS = 60_000;

/** Versions kept per page; older ones are removed. */
export const MAX_VERSIONS = 100;

type Tx = Pick<WorkspaceDb, 'select' | 'insert' | 'delete'>;
type Reader = Pick<WorkspaceDb, 'select'>;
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
 * so every AI or agent change can be taken back. A database row's version
 * keeps its property values beside its document (#935), and a change to
 * them counts as an edit of the page.
 */
export class PageHistory {
  #db: WorkspaceDb;
  #pauseMs: number;
  #pending = new Map<string, Pending>();
  /** Called with the page id after a version is saved. */
  #saved: (id: string) => void;
  /** Reads a page's stored state, or undefined once it is gone. */
  #load: (id: string) => Uint8Array | undefined;
  /** A row page's values to keep, or null for a page that is no row. */
  #rowValues: (tx: Reader, id: string) => RowValues | null;

  constructor(
    db: WorkspaceDb,
    {
      pauseMs = VERSION_PAUSE_MS,
      load,
      saved,
      rowValues,
    }: {
      pauseMs?: number;
      load: (id: string) => Uint8Array | undefined;
      saved: (id: string) => void;
      rowValues: (tx: Reader, id: string) => RowValues | null;
    },
  ) {
    this.#db = db;
    this.#pauseMs = pauseMs;
    this.#load = load;
    this.#saved = saved;
    this.#rowValues = rowValues;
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
   * `before`, for a change to a row's values: they leave its document as
   * it is, so this reads it. Call inside the change's transaction.
   */
  beforeValues(tx: Tx, pageId: string, author: PageVersionAuthor): boolean {
    // Nothing to save: no document to read (a bulk edit's rows, #998).
    if (this.#pending.get(pageId)?.author === author) return false;
    return (
      this.#withDoc(pageId, (doc) => this.before(tx, pageId, doc, author)) ??
      false
    );
  }

  /**
   * Call after a change is committed: a version of it is saved once no
   * further change comes for a while.
   */
  after(pageId: string, author: PageVersionAuthor): void {
    const pending = this.#pending.get(pageId);
    if (pending) clearTimeout(pending.timer);
    const timer = setTimeout(() => this.#settle(pageId), this.#pauseMs);
    timer.unref();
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
    const properties = this.#rowValues(tx, pageId);
    const latest = tx
      .select({
        snapshot: pageVersions.snapshot,
        properties: pageVersions.properties,
      })
      .from(pageVersions)
      .where(eq(pageVersions.pageId, pageId))
      .orderBy(desc(pageVersions.id))
      .limit(1)
      .get();
    if (
      restoredFrom === null &&
      (latest
        ? Y.equalSnapshots(Y.decodeSnapshot(latest.snapshot), snapshot) &&
          sameRowValues(latest.properties, properties)
        : isEmpty(doc) && isEmptyRow(properties))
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
        properties,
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

  /**
   * The page as it is now, as a saved version: changes not yet in one are
   * saved first, by whoever made them. Undefined for a page with no
   * version (an empty one) or that is gone.
   */
  keep(pageId: string): PageVersion | undefined {
    const author = this.#pending.get(pageId)?.author ?? 'user';
    const saved = this.#withDoc(pageId, (doc) =>
      this.#db.transaction((tx) => this.save(tx, pageId, doc, author)),
    );
    if (saved) {
      this.#clear(pageId);
      this.#saved(pageId);
    }
    const latest = this.#db
      .select({
        id: pageVersions.id,
        createdAt: pageVersions.createdAt,
        author: pageVersions.author,
        restoredFrom: pageVersions.restoredFrom,
      })
      .from(pageVersions)
      .where(eq(pageVersions.pageId, pageId))
      .orderBy(desc(pageVersions.id))
      .limit(1)
      .get();
    return latest && toVersion(latest);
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
    let saved: boolean | undefined;
    try {
      saved = this.#withDoc(pageId, (doc) =>
        this.#db.transaction((tx) =>
          this.save(tx, pageId, doc, pending.author),
        ),
      );
    } catch (error) {
      // A closed database during shutdown, for one; the page itself is safe.
      console.error('[host] could not save a page version', error);
      return;
    }
    if (saved) this.#saved(pageId);
  }

  /** Runs `use` on the page's stored document; undefined once it is gone. */
  #withDoc<T>(pageId: string, use: (doc: Y.Doc) => T): T | undefined {
    const state = this.#load(pageId);
    if (!state) return undefined;
    // A guid of its own: a random one costs more than reading many a row.
    const doc = new Y.Doc({ guid: pageId });
    try {
      Y.applyUpdate(doc, state);
      return use(doc);
    } finally {
      doc.destroy();
    }
  }
}

/**
 * Puts the content of the stored version `state` in place of `doc`'s own,
 * as one change on top of it, for a restore.
 */
export function putBackContent(doc: Y.Doc, state: Uint8Array): void {
  const old = new Y.Doc();
  try {
    Y.applyUpdate(old, state);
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
  } finally {
    old.destroy();
  }
}

/** True for no row, or a row with no values yet, as a new row starts. */
const isEmptyRow = (values: RowValues | null): boolean =>
  values === null || Object.keys(values).length === 0;

/** True for a page with no content at all, as a new page starts. */
function isEmpty(doc: Y.Doc): boolean {
  return doc.getXmlFragment(PAGE_CONTENT_FIELD).length === 0;
}
