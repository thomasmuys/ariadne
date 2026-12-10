import {
  COMMENT_MARK,
  MAX_COMMENT_QUOTE,
  PAGE_CONTENT_FIELD,
  type CommentAuthor,
  type CommentThread,
} from '@ariadne/contracts';
import { and, eq, sql } from 'drizzle-orm';
import * as buffer from 'lib0/buffer';
import { digest } from 'lib0/hash/sha256';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import { comments, pages } from './db/schema.ts';
import { authorOf } from './origins.ts';
import { formatText } from './page-edit.ts';
import type { PageStore } from './pages.ts';
import { RpcError } from './rpc.ts';

/** A request about comments that cannot be done, such as a missing thread. */
export class CommentError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

/**
 * The Yjs attribute that holds a comment mark for `threadId`. Comment marks
 * may overlap, so the editor stores each under its own key: the mark name and
 * a hash of the mark, as `@tiptap/y-tiptap` makes it. Writing the same key
 * keeps the editor from rewriting marks the host made.
 */
export function commentMarkKey(threadId: string): string {
  const json = { type: COMMENT_MARK, attrs: { threadId } };
  const hash = digest(buffer.encodeAny(json));
  for (let i = 6; i < hash.length; i++) hash[i % 6]! ^= hash[i]!;
  return `${COMMENT_MARK}--${buffer.toBase64(hash.slice(0, 6))}`;
}

/** The Yjs attributes that mark a passage for `threadId`. */
export function commentMark(threadId: string): Record<string, unknown> {
  return { [commentMarkKey(threadId)]: { threadId } };
}

function isCommentKey(key: string): boolean {
  return key === COMMENT_MARK || key.startsWith(`${COMMENT_MARK}--`);
}

/**
 * The text each comment thread's mark covers in a page now, by thread id.
 * Pieces of one passage split across blocks are joined with a space.
 */
export function commentPassages(doc: Y.Doc): Map<string, string> {
  const passages = new Map<string, string[]>();
  const walk = (node: Y.XmlFragment | Y.XmlElement): void => {
    for (const child of node.toArray()) {
      if (child instanceof Y.XmlElement) {
        walk(child);
        continue;
      }
      if (!(child instanceof Y.XmlText)) continue;
      const ops = child.toDelta() as {
        insert?: unknown;
        attributes?: Record<string, unknown>;
      }[];
      // One piece per block and thread, so a mark that spans runs with
      // other formatting reads as one passage.
      const pieces = new Map<string, string>();
      for (const op of ops) {
        if (typeof op.insert !== 'string' || !op.attributes) continue;
        for (const [key, value] of Object.entries(op.attributes)) {
          if (!isCommentKey(key)) continue;
          const id = (value as { threadId?: unknown } | null)?.threadId;
          if (typeof id !== 'string') continue;
          pieces.set(id, (pieces.get(id) ?? '') + op.insert);
        }
      }
      for (const [id, text] of pieces) {
        const list = passages.get(id) ?? [];
        list.push(text);
        passages.set(id, list);
      }
    }
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return new Map(
    [...passages].map(([id, list]) => [id, list.join(' ')] as const),
  );
}

/** The pieces of text that carry thread `threadId`'s mark. */
function markedRuns(
  doc: Y.Doc,
  threadId: string,
): { text: Y.XmlText; at: number; length: number }[] {
  const key = commentMarkKey(threadId);
  const runs: { text: Y.XmlText; at: number; length: number }[] = [];
  const walk = (node: Y.XmlFragment | Y.XmlElement): void => {
    for (const child of node.toArray()) {
      if (child instanceof Y.XmlElement) walk(child);
      else if (child instanceof Y.XmlText) {
        let at = 0;
        for (const op of child.toDelta() as {
          insert?: unknown;
          attributes?: Record<string, unknown>;
        }[]) {
          const length = typeof op.insert === 'string' ? op.insert.length : 1;
          if (op.attributes && key in op.attributes) {
            runs.push({ text: child, at, length });
          }
          at += length;
        }
      }
    }
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return runs;
}

/** A change to comments, for telling clients. */
export interface CommentChange {
  pageId: string;
  origin: unknown;
}

type Row = typeof comments.$inferSelect;

const now = () => new Date().toISOString();

/**
 * The order comments were written in. Times can tie within a millisecond,
 * and a clock can go back.
 */
const INSERTED = sql`rowid`;

/** Comment threads on pages. The passages' marks live in the pages. */
export class CommentStore {
  #db: WorkspaceDb;
  #listeners = new Set<(change: CommentChange) => void>();

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** Calls `listener` after every committed change. Returns an unsubscribe. */
  onChange(listener: (change: CommentChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(change: CommentChange): void {
    for (const listener of this.#listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[host] comment listener failed', error);
      }
    }
  }

  /** A page's threads, oldest first. */
  list(pageId: string): CommentThread[] {
    const rows = this.#db
      .select()
      .from(comments)
      .where(eq(comments.pageId, pageId))
      .orderBy(INSERTED)
      .all();
    return threads(rows);
  }

  /** One thread, or an error when it does not exist. */
  thread(threadId: string): CommentThread {
    const thread = this.find(threadId);
    if (!thread) throw new CommentError('Comment thread not found');
    return thread;
  }

  /** One thread, or undefined when it does not exist. */
  find(threadId: string): CommentThread | undefined {
    const rows = this.#db
      .select()
      .from(comments)
      .where(eq(comments.threadId, threadId))
      .orderBy(INSERTED)
      .all();
    return threads(rows)[0];
  }

  /** Starts a thread with id `id` on a passage already marked with it. */
  create(
    pageId: string,
    id: string,
    quote: string,
    body: string,
    origin?: unknown,
  ): CommentThread {
    this.#db.transaction((tx) => {
      const page = tx
        .select({ id: pages.id })
        .from(pages)
        .where(eq(pages.id, pageId))
        .get();
      if (!page) throw new CommentError('Page not found');
      const taken = tx
        .select({ id: comments.id })
        .from(comments)
        .where(eq(comments.id, id))
        .get();
      if (taken) throw new CommentError('That comment already exists');
      tx.insert(comments)
        .values({
          id,
          pageId,
          threadId: id,
          author: authorOf(origin),
          body,
          quote: quote.slice(0, MAX_COMMENT_QUOTE),
          resolvedAt: null,
          createdAt: now(),
        })
        .run();
    });
    this.#emit({ pageId, origin });
    return this.thread(id);
  }

  /** Adds a reply. A reply reopens a resolved thread: there is more to say. */
  reply(threadId: string, body: string, origin?: unknown): CommentThread {
    const pageId = this.#db.transaction((tx) => {
      const root = tx
        .select()
        .from(comments)
        .where(eq(comments.id, threadId))
        .get();
      if (!root || root.threadId !== root.id) {
        throw new CommentError('Comment thread not found');
      }
      tx.insert(comments)
        .values({
          id: randomUUID(),
          pageId: root.pageId,
          threadId,
          author: authorOf(origin),
          body,
          quote: null,
          resolvedAt: null,
          createdAt: now(),
        })
        .run();
      if (root.resolvedAt !== null) {
        tx.update(comments)
          .set({ resolvedAt: null })
          .where(eq(comments.id, threadId))
          .run();
      }
      return root.pageId;
    });
    this.#emit({ pageId, origin });
    return this.thread(threadId);
  }

  /** Resolves or reopens a thread. */
  resolve(
    threadId: string,
    resolved: boolean,
    origin?: unknown,
  ): CommentThread {
    const [row] = this.#db
      .update(comments)
      .set({ resolvedAt: resolved ? now() : null })
      .where(and(eq(comments.id, threadId), eq(comments.threadId, threadId)))
      .returning({ pageId: comments.pageId })
      .all();
    if (!row) throw new CommentError('Comment thread not found');
    this.#emit({ pageId: row.pageId, origin });
    return this.thread(threadId);
  }

  /** Deletes a comment, or a whole thread when it is the first comment. */
  delete(id: string, origin?: unknown): boolean {
    const pageId = this.#db.transaction((tx) => {
      const row = tx.select().from(comments).where(eq(comments.id, id)).get();
      if (!row) return undefined;
      if (row.threadId === row.id) {
        tx.delete(comments).where(eq(comments.threadId, id)).run();
      } else {
        tx.delete(comments).where(eq(comments.id, id)).run();
      }
      return row.pageId;
    });
    if (pageId === undefined) return false;
    this.#emit({ pageId, origin });
    return true;
  }

  /**
   * Every thread on every page, for agents looking for notes. Threads on
   * pages in the trash are left out; they come back with the page.
   */
  all(): CommentThread[] {
    return threads(
      this.#db
        .select()
        .from(comments)
        .where(sql`${comments.pageId} IN (SELECT id FROM live_pages)`)
        .orderBy(INSERTED)
        .all(),
    );
  }
}

/** Groups rows into threads, in the order their first comments come. */
function threads(rows: Row[]): CommentThread[] {
  const byId = new Map<string, CommentThread>();
  // Roots first, so replies always find their thread.
  for (const row of rows) {
    if (row.threadId !== row.id) continue;
    byId.set(row.id, {
      id: row.id,
      pageId: row.pageId,
      quote: row.quote ?? '',
      resolvedAt: row.resolvedAt,
      comments: [],
    });
  }
  for (const row of rows) {
    byId.get(row.threadId)?.comments.push({
      id: row.id,
      author: row.author,
      body: row.body,
      createdAt: row.createdAt,
    });
  }
  return [...byId.values()];
}

/**
 * Starts a thread on the one place `quote` appears in a page, for the AI
 * and agents: marks the passage, then stores the comment. Throws an
 * `EditError` when the text is not there exactly once.
 */
export function commentOnPassage(
  pages: PageStore,
  store: CommentStore,
  pageId: string,
  quote: string,
  body: string,
  origin: unknown,
): CommentThread {
  const id = randomUUID();
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, pages.load(pageId));
    const before = Y.encodeStateVector(doc);
    formatText(doc, quote, commentMark(id));
    const update = Y.encodeStateAsUpdate(doc, before);
    // The mark first, so clients that hear of the thread find its passage.
    pages.applyUpdate(pageId, update, origin);
    let thread: CommentThread;
    try {
      thread = store.create(pageId, id, quote, body, origin);
    } catch (error) {
      // No thread: take the mark back off.
      pages.applyUpdate(pageId, unmark(doc, id), origin);
      throw error;
    }
    return thread;
  } finally {
    doc.destroy();
  }
}

/** The update that takes thread `threadId`'s mark off every passage in `doc`. */
function unmark(doc: Y.Doc, threadId: string): Uint8Array {
  const before = Y.encodeStateVector(doc);
  doc.transact(() => {
    for (const run of markedRuns(doc, threadId)) {
      run.text.format(run.at, run.length, { [commentMarkKey(threadId)]: null });
    }
  });
  return Y.encodeStateAsUpdate(doc, before);
}

/**
 * Deletes a thread and takes its mark off the passage, the way
 * `commentOnPassage` put them there. A page already gone keeps its marks;
 * they show nothing without the thread.
 */
export function removeThread(
  pages: PageStore,
  store: CommentStore,
  thread: CommentThread,
  origin: unknown,
): void {
  const doc = new Y.Doc();
  try {
    if (pages.list().some((page) => page.id === thread.pageId)) {
      Y.applyUpdate(doc, pages.load(thread.pageId));
      if (markedRuns(doc, thread.id).length > 0)
        pages.applyUpdate(thread.pageId, unmark(doc, thread.id), origin);
    }
    store.delete(thread.id, origin);
  } finally {
    doc.destroy();
  }
}

const AUTHOR_NAMES: Record<CommentAuthor, string> = {
  user: 'User',
  ai: 'Ariadne AI',
  agent: 'Agent',
};

/**
 * Threads as text for a model: each with its id, the passage as it reads
 * now (or as it was, if it is gone) and every comment with its author.
 */
export function threadsText(
  threads: CommentThread[],
  passages: (pageId: string) => Map<string, string>,
  titleOf: (pageId: string) => string | undefined,
): string {
  return threads
    .map((thread) => {
      const now = passages(thread.pageId).get(thread.id);
      const passage =
        now === undefined
          ? `“${thread.quote}” (no longer on the page)`
          : `“${now}”`;
      const lines = [
        `## Thread ${thread.id}${thread.resolvedAt ? ' (resolved)' : ''}`,
        `Page: ${titleOf(thread.pageId) || 'Untitled'} (id: ${thread.pageId})`,
        `On: ${passage}`,
        ...thread.comments.map(
          (comment) =>
            `- ${AUTHOR_NAMES[comment.author]}, ${comment.createdAt}: ${comment.body.replace(/\r?\n/g, '\n  ')}`,
        ),
      ];
      return lines.join('\n');
    })
    .join('\n\n');
}

/** The passages of a page's threads as they read now, by thread id. */
export function pagePassages(
  pages: PageStore,
  pageId: string,
): Map<string, string> {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, pages.load(pageId));
    return commentPassages(doc);
  } catch {
    return new Map();
  } finally {
    doc.destroy();
  }
}
