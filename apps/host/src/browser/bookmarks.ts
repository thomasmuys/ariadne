import { randomUUID } from 'node:crypto';
import {
  MAX_BOOKMARKS,
  type Bookmark,
  type BookmarkImport,
  type SearchSpan,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import { scopeTerms } from '../search-scope.ts';
import { searchText, searchWords, wordTerms } from './site-words.ts';

const COLUMNS = 'id, url, title, created_at AS createdAt';

/**
 * The sites the user starred in the browser, one per address, the same in
 * every profile. Tells `onChange` listeners after each change, with the
 * connection that made it.
 */
export class Bookmarks {
  // External MCP calls have no reply to hold Undo. Keep only the last
  // 20 removals in this host, keyed by their original bookmark id.
  readonly #removed = new Map<string, Bookmark>();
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
  matching(query: string, limit: number, span: SearchSpan = {}): Bookmark[] {
    const words = searchWords(query);
    const made = scopeTerms(span, { changed: 'created_at' });
    return this.#db.$client
      .prepare<unknown[], Bookmark>(
        `SELECT ${COLUMNS} FROM bookmarks
         WHERE 1 = 1${wordTerms(words)} ${made.sql}
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(...words, ...made.args, limit);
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
      const bookmark: Bookmark = {
        id: randomUUID(),
        url,
        title,
        createdAt: this.#now().toISOString(),
      };
      this.#insert(bookmark);
      return { bookmark, changed: true };
    })();
    if (saved.changed) this.#emit(origin);
    return saved.bookmark;
  }

  find(id: string): Bookmark | undefined {
    return this.#db.$client
      .prepare<[string], Bookmark>(
        `SELECT ${COLUMNS} FROM bookmarks WHERE id = ?`,
      )
      .get(id);
  }

  removeById(id: string, keepForUndo: boolean): boolean {
    const bookmark = this.find(id);
    if (!bookmark || !this.remove(bookmark.url)) return false;
    if (keepForUndo) {
      this.#removed.set(id, bookmark);
      if (this.#removed.size > 20)
        this.#removed.delete(this.#removed.keys().next().value!);
    }
    return true;
  }

  undoRemoval(id: string): boolean {
    const bookmark = this.#removed.get(id);
    if (!bookmark) return false;
    const restored = this.restore(bookmark);
    this.#removed.delete(id);
    return restored;
  }

  /** Undo keeps the id and date, and leaves a new star on the same page alone. */
  restore(bookmark: Bookmark): boolean {
    const sqlite = this.#db.$client;
    if (
      sqlite
        .prepare('SELECT 1 FROM bookmarks WHERE url = ? OR id = ?')
        .get(bookmark.url, bookmark.id)
    )
      return false;
    this.#insert(bookmark);
    this.#emit(undefined);
    return true;
  }

  #insert(bookmark: Bookmark): void {
    const sqlite = this.#db.$client;
    const { count } = sqlite
      .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM bookmarks')
      .get()!;
    if (count >= MAX_BOOKMARKS) {
      throw new RpcError(
        'bad_request',
        `At most ${MAX_BOOKMARKS} bookmarks. Remove one first.`,
      );
    }
    sqlite
      .prepare(
        'INSERT INTO bookmarks (id, url, title, search_text, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        bookmark.id,
        bookmark.url,
        bookmark.title,
        searchText(bookmark.title, bookmark.url),
        bookmark.createdAt,
      );
  }

  /**
   * Adds bookmarks from another browser in one go. An address bookmarked
   * already keeps its bookmark, the same address twice is added once, and
   * those past `MAX_BOOKMARKS` are left out. A time in the future becomes
   * now. Tells every connection, the one that asked too: the desktop app's
   * windows share it, and the import came from none of them.
   */
  import(
    bookmarks: readonly {
      url: string;
      title: string;
      addedAt?: string | undefined;
    }[],
  ): BookmarkImport {
    const sqlite = this.#db.$client;
    const now = this.#now().toISOString();
    const result = sqlite.transaction(() => {
      const known = new Set(
        sqlite
          .prepare<[], { url: string }>('SELECT url FROM bookmarks')
          .all()
          .map(({ url }) => url),
      );
      const insert = sqlite.prepare(
        'INSERT INTO bookmarks (id, url, title, search_text, created_at) VALUES (?, ?, ?, ?, ?)',
      );
      const counts: BookmarkImport = { added: 0, existing: 0, overLimit: 0 };
      const seen = new Set<string>();
      for (const { url, title, addedAt } of bookmarks) {
        if (seen.has(url)) continue;
        seen.add(url);
        if (known.has(url)) counts.existing++;
        else if (known.size >= MAX_BOOKMARKS) counts.overLimit++;
        else {
          const added = addedAt && new Date(addedAt).toISOString();
          // Both from `toISOString`, so they compare as text.
          const createdAt = added && added < now ? added : now;
          insert.run(
            randomUUID(),
            url,
            title,
            searchText(title, url),
            createdAt,
          );
          known.add(url);
          counts.added++;
        }
      }
      return counts;
    })();
    if (result.added > 0) this.#emit(undefined);
    return result;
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
