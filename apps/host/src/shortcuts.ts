import {
  MAX_FAVOURITES,
  MAX_RECENT,
  type Shortcut,
  type ShortcutKind,
  type Shortcuts,
  type ShortcutTarget,
} from '@ariadne/contracts';
import type { WorkspaceDb } from './db/index.ts';
import { RpcError } from './rpc.ts';

/** A change to Favourites or Recent, for telling clients. `origin` made it. */
export interface ShortcutChange {
  origin: unknown;
}

interface Row {
  kind: ShortcutKind;
  id: string;
  title: string;
  number: number | null;
}

/**
 * Joins a list with its pages and tasks; rows for deleted items and pages in
 * the trash drop out. A trashed page keeps its rows, for when it comes back.
 */
const resolved = (table: 'favourites' | 'recent_items', order: string) => `
  SELECT s.kind AS kind, s.item_id AS id,
         COALESCE(p.title, t.title) AS title, t.number AS number
  FROM ${table} s
  LEFT JOIN pages p
    ON s.kind = 'page' AND p.id = s.item_id AND p.trashed_at IS NULL
  LEFT JOIN tasks t ON s.kind = 'task' AND t.id = s.item_id
  WHERE p.id IS NOT NULL OR t.id IS NOT NULL
  ORDER BY ${order}`;

const orphans = (table: 'favourites' | 'recent_items') => `
  DELETE FROM ${table}
  WHERE (kind = 'page' AND item_id NOT IN (SELECT id FROM pages))
     OR (kind = 'task' AND item_id NOT IN (SELECT id FROM tasks))`;

function toShortcut(row: Row): Shortcut {
  return {
    kind: row.kind,
    id: row.id,
    title: row.title,
    ...(row.number === null ? {} : { key: `T-${row.number}` }),
  };
}

/**
 * The sidebar's Favourites and Recent lists, stored in the workspace so they
 * survive a restart and every window sees the same ones.
 */
export class ShortcutStore {
  #db: WorkspaceDb;
  #listeners = new Set<(change: ShortcutChange) => void>();

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** Calls `listener` after every committed change. Returns an unsubscribe. */
  onChange(listener: (change: ShortcutChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(origin: unknown): void {
    for (const listener of this.#listeners) {
      try {
        listener({ origin });
      } catch (error) {
        console.error('[host] shortcut change listener failed', error);
      }
    }
  }

  list(): Shortcuts {
    const sqlite = this.#db.$client;
    return {
      favourites: sqlite
        .prepare<[], Row>(resolved('favourites', 's.position'))
        .all()
        .map(toShortcut),
      recent: sqlite
        .prepare<[], Row>(resolved('recent_items', 's.sequence DESC'))
        .all()
        .slice(0, MAX_RECENT)
        .map(toShortcut),
    };
  }

  /** Stars or unstars a page or task. A star goes to the end of Favourites. */
  star(target: ShortcutTarget, starred: boolean, origin?: unknown): Shortcuts {
    const sqlite = this.#db.$client;
    const changed = sqlite.transaction(() => {
      if (!starred) {
        return (
          sqlite
            .prepare('DELETE FROM favourites WHERE kind = ? AND item_id = ?')
            .run(target.kind, target.id).changes > 0
        );
      }
      this.#mustExist(target);
      sqlite.prepare(orphans('favourites')).run();
      const exists = sqlite
        .prepare('SELECT 1 FROM favourites WHERE kind = ? AND item_id = ?')
        .get(target.kind, target.id);
      if (exists) return false;
      const { count, next } = sqlite
        .prepare<[], { count: number; next: number }>(
          // Stars on pages in the trash don't show, so they don't count.
          `SELECT
             COUNT(*) FILTER (WHERE NOT (kind = 'page' AND item_id IN
               (SELECT id FROM pages WHERE trashed_at IS NOT NULL))) AS count,
             COALESCE(MAX(position) + 1, 0) AS next
           FROM favourites`,
        )
        .get()!;
      if (count >= MAX_FAVOURITES) {
        throw new RpcError(
          'bad_request',
          `At most ${MAX_FAVOURITES} favourites. Unstar one first.`,
        );
      }
      sqlite
        .prepare(
          'INSERT INTO favourites (kind, item_id, position) VALUES (?, ?, ?)',
        )
        .run(target.kind, target.id, next);
      return true;
    })();
    if (changed) this.#emit(origin);
    return this.list();
  }

  /** Puts a page or task at the top of Recent and drops the oldest beyond the limit. */
  opened(target: ShortcutTarget, origin?: unknown): Shortcuts {
    const sqlite = this.#db.$client;
    const changed = sqlite.transaction(() => {
      this.#mustExist(target);
      const latest = sqlite
        .prepare<[], { kind: string; item_id: string; sequence: number }>(
          'SELECT kind, item_id, sequence FROM recent_items ORDER BY sequence DESC LIMIT 1',
        )
        .get();
      if (latest?.kind === target.kind && latest.item_id === target.id) {
        return false;
      }
      sqlite
        .prepare(
          `INSERT INTO recent_items (kind, item_id, sequence) VALUES (?, ?, ?)
           ON CONFLICT (kind, item_id) DO UPDATE SET sequence = excluded.sequence`,
        )
        .run(target.kind, target.id, (latest?.sequence ?? 0) + 1);
      sqlite.prepare(orphans('recent_items')).run();
      sqlite
        .prepare(
          `DELETE FROM recent_items WHERE sequence NOT IN (
             SELECT sequence FROM recent_items ORDER BY sequence DESC LIMIT ?)`,
        )
        .run(MAX_RECENT);
      return true;
    })();
    if (changed) this.#emit(origin);
    return this.list();
  }

  #mustExist({ kind, id }: ShortcutTarget): void {
    const found = this.#db.$client
      .prepare(
        kind === 'page'
          ? 'SELECT 1 FROM pages WHERE id = ? AND trashed_at IS NULL'
          : 'SELECT 1 FROM tasks WHERE id = ?',
      )
      .get(id);
    if (!found) throw new RpcError('bad_request', `No such ${kind}`);
  }
}
