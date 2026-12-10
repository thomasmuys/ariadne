import { randomUUID } from 'node:crypto';
import { MAX_BOOKMARKS, type Bookmark } from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import { searchText, searchWords, wordTerms } from './site-words.ts';

const COLUMNS = 'id, url, title, created_at AS createdAt';

/**
 * The sites the user starred in the browser, one per address, the same in
 * every profile. Tells `onChange` listeners after each change, with the
 * connection that made it.
 */
export class Bookmarks {
  readonly #db: WorkspaceDb;
  readonly #now: () => Date;
  readonly #listeners = new Set<(origin: unknown) => void>();

  constructor(db: WorkspaceDb, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  /** Calls `listener` after every change. Returns an unsubscribe. */
  onChange(listener: (origin: unknown) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(origin: unknown): void {
    for (const listener of this.#listeners) {
      try {
        listener(origin);
      } catch (error) {
        console.error('[host] bookmark change listener failed', error);
      }
    }
  }

  /**
   * Bookmarks with every word of `query` in their title or address, newest
   * first; all of them, up to `limit`, when no word was typed.
   */
  matching(query: string, limit: number): Bookmark[] {
    const words = searchWords(query);
    return this.#db.$client
      .prepare<unknown[], Bookmark>(
        `SELECT ${COLUMNS} FROM bookmarks WHERE 1 = 1${wordTerms(words)}
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(...words, limit);
  }

  /** Bookmarks `url`, or gives its bookmark the new title. */
  add(url: string, title: string, origin?: unknown): Bookmark {
    const sqlite = this.#db.$client;
    const saved = sqlite.transaction(() => {
      const existing = sqlite
        .prepare<[string], Bookmark>(
          `SELECT ${COLUMNS} FROM bookmarks WHERE url = ?`,
        )
        .get(url);
      if (existing) {
        if (existing.title === title) return { bookmark: existing };
        sqlite
          .prepare(
            'UPDATE bookmarks SET title = ?, search_text = ? WHERE id = ?',
          )
          .run(title, searchText(title, url), existing.id);
        return { bookmark: { ...existing, title }, changed: true };
      }
      const { count } = sqlite
        .prepare<[], { count: number }>(
          'SELECT COUNT(*) AS count FROM bookmarks',
        )
        .get()!;
      if (count >= MAX_BOOKMARKS) {
        throw new RpcError(
          'bad_request',
          `At most ${MAX_BOOKMARKS} bookmarks. Remove one first.`,
        );
      }
      const bookmark: Bookmark = {
        id: randomUUID(),
        url,
        title,
        createdAt: this.#now().toISOString(),
      };
      sqlite
        .prepare(
          'INSERT INTO bookmarks (id, url, title, search_text, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(
          bookmark.id,
          url,
          title,
          searchText(title, url),
          bookmark.createdAt,
        );
      return { bookmark, changed: true };
    })();
    if (saved.changed) this.#emit(origin);
    return saved.bookmark;
  }

  /** Removes the bookmark for `url`; false when there was none. */
  remove(url: string, origin?: unknown): boolean {
    const removed =
      this.#db.$client.prepare('DELETE FROM bookmarks WHERE url = ?').run(url)
        .changes > 0;
    if (removed) this.#emit(origin);
    return removed;
  }
}
