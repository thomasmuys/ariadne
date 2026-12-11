import {
  localDay,
  todayLists,
  type Task,
  type TaskToday,
  type TodayLists,
} from '@ariadne/contracts';
import { and, asc, eq, gte, inArray, isNotNull, ne, or } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { tasks } from '../db/schema.ts';
import { loadTasks } from './store/load.ts';
import { requireTask } from './store/queries.ts';
import type { TaskRow, Tx } from './store/rows.ts';

/**
 * Today: the tasks the user chose to do on a day, in their order (see
 * `task-today.ts` in contracts). Choosing a task changes none of its
 * fields, so it neither counts as a change in its activity nor moves its
 * last-changed time.
 */
export class TodayList {
  #db: WorkspaceDb;
  /** Tells listeners the tasks changed. */
  #changed: (origin: unknown) => void;

  constructor(db: WorkspaceDb, changed: (origin: unknown) => void) {
    this.#db = db;
    this.#changed = changed;
  }

  /** What Today lists on `today`, a day as `YYYY-MM-DD`. */
  lists(today: string = localDay()): TodayLists {
    // Done ones from earlier days are never listed, so never loaded.
    const rows = this.#db
      .select()
      .from(tasks)
      .where(
        or(
          gte(tasks.todayOn, today),
          and(isNotNull(tasks.todayOn), ne(tasks.status, 'done')),
        ),
      )
      .all();
    return todayLists(loadTasks(this.#db, rows), today);
  }

  /**
   * Puts tasks `ids` in Today for `day`, in that order, at `index` among the
   * tasks already chosen for it (the end when left out). Returns the tasks
   * that changed.
   */
  plan(
    ids: readonly string[],
    { day, index }: { day: string; index?: number | undefined },
    origin?: unknown,
  ): Task[] {
    const wanted = new Set(ids);
    return this.#write(origin, (tx) => {
      for (const id of ids) requireTask(tx, id);
      const there = tx
        .select()
        .from(tasks)
        .where(gte(tasks.todayOn, day))
        .orderBy(asc(tasks.todayPosition), asc(tasks.number))
        .all();
      const byId = new Map(there.map((row) => [row.id, row]));
      const order = there.map((row) => row.id).filter((id) => !wanted.has(id));
      order.splice(Math.min(index ?? order.length, order.length), 0, ...ids);
      // Numbered afresh each time: the list is short, and an undo keeps
      // the places it took back (`task-undo.ts`).
      return order.filter((id, position) => {
        const row = byId.get(id);
        const kept = !wanted.has(id) && row?.todayOn;
        const today = { day: kept || day, position };
        if (row?.todayOn === today.day && row.todayPosition === position)
          return false;
        setToday(tx, id, today);
        return true;
      });
    });
  }

  /** Takes tasks `ids` out of Today. Returns the tasks that changed. */
  leave(ids: readonly string[], origin?: unknown): Task[] {
    return this.#write(origin, (tx) => {
      const left = tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(inArray(tasks.id, [...ids]), isNotNull(tasks.todayOn)))
        .all()
        .map((row) => row.id);
      for (const id of left) setToday(tx, id, null);
      return left;
    });
  }

  /**
   * Puts tasks back where they were in Today, for undo: out of it, or at
   * their old place among the tasks there now (the others were numbered
   * afresh since, so a stored position alone could tie). Earlier places go
   * first, so each lands where it stood.
   */
  restore(
    places: readonly { id: string; today: TaskToday | null }[],
    origin?: unknown,
  ): void {
    const out = places.filter((p) => p.today === null).map((p) => p.id);
    if (out.length > 0) this.leave(out, origin);
    const back = places.flatMap(({ id, today }) =>
      today ? [{ id, today }] : [],
    );
    back.sort((a, b) => a.today.position - b.today.position);
    for (const { id, today } of back)
      this.plan([id], { day: today.day, index: today.position }, origin);
  }

  /** Runs `write`, which returns the ids it changed, and tells listeners. */
  #write(origin: unknown, write: (tx: Tx) => string[]): Task[] {
    const changed = this.#db.transaction((tx) => {
      const ids = write(tx);
      if (ids.length === 0) return [];
      const rows = tx
        .select()
        .from(tasks)
        .where(inArray(tasks.id, ids))
        .orderBy(asc(tasks.number))
        .all();
      return loadTasks(tx, rows);
    });
    if (changed.length > 0) this.#changed(origin);
    return changed;
  }
}

function setToday(tx: Tx, id: string, today: TaskToday | null): void {
  const set: Pick<TaskRow, 'todayOn' | 'todayPosition'> = {
    todayOn: today?.day ?? null,
    todayPosition: today?.position ?? null,
  };
  tx.update(tasks).set(set).where(eq(tasks.id, id)).run();
}
