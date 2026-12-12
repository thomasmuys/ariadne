import {
  MAX_FAVOURITES,
  MAX_RECENT,
  type RecentItem,
  type RecentKind,
  type RecentTarget,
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

interface Row<Kind extends RecentKind = RecentKind> {
  kind: Kind;
  id: string;
  title: string;
  number: number | null;
}

/**
 * The table each kind of item points into; trashed pages don't count. A
 * message's id is its number in `mail_messages`, kept as text.
 */
const TABLE: Record<RecentKind, string> = {
  page: 'live_pages',
  task: 'tasks',
  conversation: 'conversations',
  mail: 'mail_messages',
  run: 'agent_runs',
};

/**
 * Joins a list with its pages, tasks, conversations, messages and runs; rows
 * for deleted items and things in the trash drop out. A trashed page or task
 * keeps its rows, for when it comes back.
 */
const resolved = (table: 'favourites' | 'recent_items', order: string) => `
  SELECT s.kind AS kind, s.item_id AS id,
         COALESCE(p.title, t.title, c.title, m.subject, r.title) AS title,
         t.number AS number
  FROM ${table} s
  LEFT JOIN live_pages p ON s.kind = 'page' AND p.id = s.item_id
  LEFT JOIN tasks t ON s.kind = 'task' AND t.id = s.item_id
  LEFT JOIN conversations c ON s.kind = 'conversation' AND c.id = s.item_id
  LEFT JOIN mail_messages m
    ON s.kind = 'mail' AND m.id = CAST(s.item_id AS INTEGER)
  LEFT JOIN agent_runs r ON s.kind = 'run' AND r.id = s.item_id
  WHERE p.id IS NOT NULL OR t.id IS NOT NULL OR c.id IS NOT NULL
     OR m.id IS NOT NULL OR r.id IS NOT NULL
  ORDER BY ${order}`;

const orphans = (table: 'favourites' | 'recent_items') => `
  DELETE FROM ${table}
  WHERE (kind = 'page' AND item_id NOT IN (SELECT id FROM pages))
     OR (kind = 'task' AND item_id NOT IN (SELECT id FROM tasks)
         AND item_id NOT IN
           (SELECT value FROM task_trash, json_each(task_trash.task_ids)))
     OR (kind = 'conversation'
         AND item_id NOT IN (SELECT id FROM conversations))
     OR (kind = 'mail' AND NOT EXISTS
           (SELECT 1 FROM mail_messages m WHERE m.id = CAST(item_id AS INTEGER)))
     OR (kind = 'run' AND item_id NOT IN (SELECT id FROM agent_runs))`;

function toItem<Kind extends RecentKind>(
  row: Row<Kind>,
): RecentItem & { kind: Kind } {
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
        // Favourites hold only what can be starred.
        .prepare<[], Row<ShortcutKind>>(resolved('favourites', 's.position'))
        .all()
        .map(toItem),
      recent: sqlite
        .prepare<[], Row>(resolved('recent_items', 's.sequence DESC'))
        .all()
        .slice(0, MAX_RECENT)
        .map(toItem),
    };
  }

  /** Stars or unstars a page, task or conversation. A star goes to the end of Favourites. */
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
             COUNT(*) FILTER (WHERE kind != 'page' OR item_id IN
               (SELECT id FROM live_pages)) AS count,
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

  /** Puts an item at the top of Recent and drops the oldest beyond the limit. */
  opened(target: RecentTarget, origin?: unknown): Shortcuts {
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

  #mustExist({ kind, id }: RecentTarget): void {
    const found = this.#db.$client
      .prepare(`SELECT 1 FROM ${TABLE[kind]} WHERE id = ?`)
      .get(id);
    if (!found) throw new RpcError('bad_request', `No such ${kind}`);
  }
}
