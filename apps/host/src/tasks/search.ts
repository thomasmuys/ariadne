import type { TaskSearchHit, TaskStatus } from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { matchQuery } from '../search.ts';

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

/**
 * Word search over task titles, kept in the `task_search` table by
 * triggers, so a search reads a few rows instead of every task.
 */
export class TaskSearch {
  #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /**
   * Up to `limit` tasks: the one whose key `input` is (`T-3`, `t3`), then
   * those with every typed word starting a word of their title, open ones before
   * done ones, most recently changed first.
   */
  search(input: string, limit: number): TaskSearchHit[] {
    const sqlite = this.#db.$client;
    const keyed = /^t-?(\d{1,15})$/i.exec(input.trim());
    const byKey = keyed
      ? (sqlite
          .prepare(
            'SELECT id, number, title, status FROM tasks WHERE number = ?',
          )
          .get(Number(keyed[1])) as HitRow | undefined)
      : undefined;
    // A typed key finds titles that mention it (`Fix T-3`), not any title
    // with words starting with `t` and `3`.
    const query = keyed ? `"t ${Number(keyed[1])}"` : matchQuery(input);
    const byTitle = query
      ? (sqlite
          .prepare(
            `SELECT t.id, t.number, t.title, t.status
             FROM task_search s JOIN tasks t ON t.id = s.task_id
             WHERE task_search MATCH ? AND t.id IS NOT ?
             ORDER BY t.status = 'done', t.updated_at DESC
             LIMIT ?`,
          )
          .all(query, byKey?.id ?? null, byKey ? limit - 1 : limit) as HitRow[])
      : [];
    return [...(byKey ? [byKey] : []), ...byTitle].map(toHit);
  }
}
