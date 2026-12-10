import { and, isNotNull, lte } from 'drizzle-orm';
import { tasks } from '../../db/schema.ts';
import { now, type TaskRow, type Tx } from './rows.ts';

/** Whether a reminder is due at `at` (an ISO time from `toISOString`). */
export function hasDueReminders(tx: Tx, at: string): boolean {
  return (
    tx.select({ id: tasks.id }).from(tasks).where(dueAt(at)).limit(1).all()
      .length > 0
  );
}

/**
 * Clears every reminder due at `at`. Returns how many it cleared and the
 * tasks that are not done: a task finished before its reminder needs no
 * notice.
 */
export function takeDueReminders(
  tx: Tx,
  at: string,
): { taken: number; open: TaskRow[] } {
  const taken = tx
    .update(tasks)
    .set({ remindAt: null, updatedAt: now() })
    .where(dueAt(at))
    .returning()
    .all();
  return {
    taken: taken.length,
    open: taken.filter((row) => row.status !== 'done'),
  };
}

const dueAt = (at: string) =>
  and(isNotNull(tasks.remindAt), lte(tasks.remindAt, at));
