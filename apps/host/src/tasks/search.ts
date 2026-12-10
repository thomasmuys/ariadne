import type { TaskSearchHit, TaskStatus } from '@ariadne/contracts';
import * as Y from 'yjs';
import type { WorkspaceDb } from '../db/index.ts';
import { matchQuery, pageText } from '../search.ts';

interface HitRow {
  id: string;
  number: number;
  title: string;
  status: TaskStatus;
}

const toHit = ({ id, number, title, status }: HitRow): TaskSearchHit => ({
  id,
  key: `T-${number}`,
  title,
  status,
});

/** Where a task search looks, and how many tasks it may return. */
export interface TaskSearchScope {
  limit: number;
  /** Only this project's tasks; undefined searches them all. */
  projectId?: string | undefined;
}

/**
 * Word search over task titles and descriptions, kept in the `task_search`
 * table, so a search reads a few rows instead of every task. Triggers keep
 * titles in step; a description is read into the index before the next
 * search after it changes (the triggers list it in `task_search_stale`).
 */
export class TaskSearch {
  #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
    this.#readStale();
  }

  /**
   * Up to `limit` tasks: the one whose key `input` is (`T-3`, `t3`), then
   * those with every typed word starting a word of their title or
   * description, open ones before done ones, title matches before matches
   * in the description alone, most recently changed (then made) first.
   */
  search(
    input: string,
    { limit, projectId }: TaskSearchScope,
  ): TaskSearchHit[] {
    this.#readStale();
    const sqlite = this.#db.$client;
    const inProject = projectId === undefined ? '' : 'AND project_id = ?';
    const scope = projectId === undefined ? [] : [projectId];
    const keyed = /^t-?(\d{1,15})$/i.exec(input.trim());
    const byKey = keyed
      ? (sqlite
          .prepare(
            `SELECT id, number, title, status FROM tasks
             WHERE number = ? ${inProject}`,
          )
          .get(Number(keyed[1]), ...scope) as HitRow | undefined)
      : undefined;
    // A typed key finds tasks that mention it (`Fix T-3`), not any task
    // with words starting with `t` and `3`.
    const query = keyed ? `"t ${Number(keyed[1])}"` : matchQuery(input);
    const rest = byKey ? limit - 1 : limit;
    // `bm25` with only the title weighed is 0 when no title word matched.
    const byWords =
      query && rest > 0
        ? (sqlite
            .prepare(
              `SELECT t.id, t.number, t.title, t.status
               FROM task_search s JOIN tasks t ON t.id = s.task_id
               WHERE task_search MATCH ? AND t.id IS NOT ? ${inProject}
               ORDER BY t.status = 'done', bm25(task_search, 0, 1, 0) = 0,
                 t.updated_at DESC, t.number DESC
               LIMIT ?`,
            )
            .all(query, byKey?.id ?? null, ...scope, rest) as HitRow[])
        : [];
    return [...(byKey ? [byKey] : []), ...byWords].map(toHit);
  }

  /** Reads the descriptions changed since the last search into the index. */
  #readStale(): void {
    const sqlite = this.#db.$client;
    const ids = sqlite
      .prepare('SELECT task_id AS id FROM task_search_stale')
      .all() as { id: string }[];
    if (ids.length === 0) return;
    const read = sqlite.prepare(
      'SELECT state FROM task_docs WHERE task_id = ?',
    );
    const write = sqlite.prepare(
      'UPDATE task_search SET body = ? WHERE task_id = ?',
    );
    const done = sqlite.prepare(
      'DELETE FROM task_search_stale WHERE task_id = ?',
    );
    sqlite.transaction(() => {
      // One description in memory at a time.
      for (const { id } of ids) {
        const row = read.get(id) as { state: Buffer } | undefined;
        // A deleted task has no description and no row to update.
        if (row) write.run(descriptionText(row.state), id);
        done.run(id);
      }
    })();
  }
}

function descriptionText(state: Buffer): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, new Uint8Array(state));
    return pageText(doc);
  } finally {
    doc.destroy();
  }
}
