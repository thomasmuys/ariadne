import type { TaskSearchHit, TaskStatus } from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { matchQuery, stateText } from '../search.ts';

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

/** Descriptions read into the index per transaction. */
const STALE_BATCH = 500;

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
  }

  /**
   * Up to `limit` tasks: the one whose key `input` is (`T-3`, `t3`), then
   * those with every typed word starting a word of their title or
   * description, open ones before done ones, title matches before matches
   * in the description alone, most recently changed (then made) first.
   * Writes first: it reads changed descriptions into the index.
   */
  search(
    input: string,
    { limit, projectId }: TaskSearchScope,
  ): TaskSearchHit[] {
    this.#readStale();
    const sqlite = this.#db.$client;
    const inProject = (table: string) =>
      projectId === undefined ? '' : `AND ${table}project_id = ?`;
    const scope = projectId === undefined ? [] : [projectId];
    const keyed = /^t-?(\d{1,15})$/i.exec(input.trim());
    const byKey = keyed
      ? (sqlite
          .prepare(
            `SELECT id, number, title, status FROM tasks
             WHERE number = ? ${inProject('')}`,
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
               WHERE task_search MATCH ? AND t.id IS NOT ? ${inProject('t.')}
               ORDER BY t.status = 'done', bm25(task_search, 0, 1, 0) = 0,
                 t.updated_at DESC, t.number DESC
               LIMIT ?`,
            )
            .all(query, byKey?.id ?? null, ...scope, rest) as HitRow[])
        : [];
    return [...(byKey ? [byKey] : []), ...byWords].map(toHit);
  }

  /**
   * Reads the descriptions changed since the last search into the index, a
   * batch per transaction, so the first search after migration 0053 (every
   * description stale) doesn't hold the database in one long write.
   */
  #readStale(): void {
    const sqlite = this.#db.$client;
    const next = sqlite.prepare(
      'SELECT task_id AS id FROM task_search_stale LIMIT ?',
    );
    const read = sqlite.prepare(
      'SELECT state FROM task_docs WHERE task_id = ?',
    );
    const write = sqlite.prepare(
      'UPDATE task_search SET body = ? WHERE task_id = ?',
    );
    const done = sqlite.prepare(
      'DELETE FROM task_search_stale WHERE task_id = ?',
    );
    const batch = sqlite.transaction((ids: { id: string }[]) => {
      // One description in memory at a time.
      for (const { id } of ids) {
        const row = read.get(id) as { state: Buffer } | undefined;
        // A deleted task has no description and no row to update.
        if (row) write.run(stateText(row.state), id);
        done.run(id);
      }
    });
    // Each batch clears the rows it read, so the loop ends.
    for (;;) {
      const ids = next.all(STALE_BATCH) as { id: string }[];
      if (ids.length === 0) return;
      batch(ids);
    }
  }
}
