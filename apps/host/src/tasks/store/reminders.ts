import { and, asc, isNotNull, lte, ne } from 'drizzle-orm';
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

/** The earliest reminder on a task that is not done, or null. */
export function nextReminder(tx: Tx): string | null {
  const [next] = tx
    .select({ remindAt: tasks.remindAt })
    .from(tasks)
    .where(and(isNotNull(tasks.remindAt), ne(tasks.status, 'done')))
    .orderBy(asc(tasks.remindAt))
    .limit(1)
    .all();
  return next?.remindAt ?? null;
}

const dueAt = (at: string) =>
  and(isNotNull(tasks.remindAt), lte(tasks.remindAt, at));
