import type { TaskComment } from '@ariadne/contracts';
import { inArray } from 'drizzle-orm';
import { taskComments } from '../../db/task-activity-schema.ts';
import type { Tx } from '../store/rows.ts';

/** A stored comment as clients see it. */
export function toComment(row: typeof taskComments.$inferSelect): TaskComment {
  return {
    id: row.id,
    state: row.state ? row.state.toString('base64') : '',
    editedAt: row.editedAt,
    deletedAt: row.deletedAt,
  };
}

/** The comments of the `commented` entries among `rows`, by entry id. */
export function commentsOf(
  tx: Pick<Tx, 'select'>,
  rows: readonly { id: number; kind: string }[],
): Map<number, TaskComment> {
  const ids = rows.filter((row) => row.kind === 'commented').map((r) => r.id);
  if (ids.length === 0) return new Map();
  return new Map(
    tx
      .select()
      .from(taskComments)
      .where(inArray(taskComments.entryId, ids))
      .all()
      .map((row) => [row.entryId, toComment(row)]),
  );
}
