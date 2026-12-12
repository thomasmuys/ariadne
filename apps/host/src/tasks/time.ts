import {
  timeEntryProblem,
  type RunningTimer,
  type TimeEntry,
} from '@ariadne/contracts';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../db/index.ts';
import { tasks, timeEntries } from '../db/schema.ts';
import type { TaskStore } from './store.ts';
import { requireTask } from './store/queries.ts';
import { TaskError, type Tx } from './store/rows.ts';

type EntryRow = typeof timeEntries.$inferSelect;

/** Time entries of these tasks changed. */
export interface TimeChange {
  taskIds: string[];
}

const toEntry = ({ id, taskId, startedAt, endedAt }: EntryRow): TimeEntry => ({
  id,
  taskId,
  startedAt,
  endedAt,
});

/**
 * Time spent on tasks: the running timer and the entries before it. At most
 * one timer runs; starting one stops the other. Entries go with their task.
 */
export class TimeEntryStore {
  #db: WorkspaceDb;
  #now: () => Date;
  #listeners = new Set<(change: TimeChange) => void>();
  /** The task the timer ran on at the last change, to notice it go. */
  #runningTask: string | undefined;

  constructor(db: WorkspaceDb, { now = () => new Date() } = {}) {
    this.#db = db;
    this.#now = now;
  }

  /** Calls `listener` after every committed change. Returns an unsubscribe. */
  onChange(listener: (change: TimeChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Tells listeners about the running timer's task whenever tasks change: a
   * rename changes what the title bar shows, and a deleted task takes its
   * timer along without a change here. The window that made the change hears
   * this too, unlike the task change itself.
   */
  follow(tasks: Pick<TaskStore, 'onChange'>): void {
    this.#runningTask = runningRow(this.#db)?.taskId;
    tasks.onChange((change) => {
      if (change.kind !== 'list') return;
      const ids = [this.#runningTask, runningRow(this.#db)?.taskId].filter(
        (id): id is string => id !== undefined,
      );
      if (ids.length > 0) this.#emit(ids);
    });
  }

  #emit(taskIds: readonly string[]): void {
    this.#runningTask = runningRow(this.#db)?.taskId;
    const change = { taskIds: [...new Set(taskIds)] };
    for (const listener of this.#listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[host] time change listener failed', error);
      }
    }
  }

  /** A task's entries, newest first. */
  list(taskId: string): TimeEntry[] {
    requireTask(this.#db, taskId);
    return this.#db
      .select()
      .from(timeEntries)
      .where(eq(timeEntries.taskId, taskId))
      .orderBy(desc(timeEntries.startedAt))
      .all()
      .map(toEntry);
  }

  /** The running timer and its task, or null. */
  running(): RunningTimer | null {
    const row = this.#db
      .select({ entry: timeEntries, key: tasks.number, title: tasks.title })
      .from(timeEntries)
      .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
      .where(isNull(timeEntries.endedAt))
      .get();
    if (!row) return null;
    return {
      entry: toEntry(row.entry),
      taskKey: `T-${row.key}`,
      taskTitle: row.title,
    };
  }

  /**
   * Starts a timer on `taskId`, stopping the one on any other task. A timer
   * already running on this task keeps going.
   */
  start(taskId: string): TimeEntry {
    const { entry, changed } = this.#db.transaction((tx) => {
      requireTask(tx, taskId);
      const running = runningRow(tx);
      if (running?.taskId === taskId)
        return { entry: toEntry(running), changed: [] };
      const at = this.#now().toISOString();
      if (running) stopRow(tx, running, at);
      const row: EntryRow = {
        id: randomUUID(),
        taskId,
        startedAt: at,
        endedAt: null,
      };
      tx.insert(timeEntries).values(row).run();
      return {
        entry: toEntry(row),
        changed: running ? [running.taskId, taskId] : [taskId],
      };
    });
    if (changed.length > 0) this.#emit(changed);
    return entry;
  }

  /** Stops timer `id`. One that already stopped is returned unchanged. */
  stop(id: string): TimeEntry {
    const row = requireEntry(this.#db, id);
    if (row.endedAt !== null) return toEntry(row);
    const stopped = stopRow(this.#db, row, this.#now().toISOString());
    this.#emit([row.taskId]);
    return toEntry(stopped);
  }

  /** Adds a finished entry by hand. */
  add(
    taskId: string,
    times: { startedAt: string; endedAt: string },
  ): TimeEntry {
    this.#check(times);
    const row: EntryRow = {
      id: randomUUID(),
      taskId,
      startedAt: canonical(times.startedAt),
      endedAt: canonical(times.endedAt),
    };
    this.#db.transaction((tx) => {
      requireTask(tx, taskId);
      tx.insert(timeEntries).values(row).run();
    });
    this.#emit([taskId]);
    return toEntry(row);
  }

  /**
   * Changes an entry's start or end. An end stops a running entry; a
   * stopped one never runs again.
   */
  update(
    id: string,
    times: { startedAt?: string | undefined; endedAt?: string | undefined },
  ): TimeEntry {
    const row = this.#db.transaction((tx) => {
      const before = requireEntry(tx, id);
      const next = {
        startedAt: times.startedAt
          ? canonical(times.startedAt)
          : before.startedAt,
        endedAt: times.endedAt ? canonical(times.endedAt) : before.endedAt,
      };
      this.#check(next);
      tx.update(timeEntries).set(next).where(eq(timeEntries.id, id)).run();
      return { ...before, ...next };
    });
    this.#emit([row.taskId]);
    return toEntry(row);
  }

  delete(id: string): string {
    const [row] = this.#db
      .delete(timeEntries)
      .where(eq(timeEntries.id, id))
      .returning()
      .all();
    if (!row) throw new TaskError('Time entry not found');
    this.#emit([row.taskId]);
    return id;
  }

  /** Undo a log, start, stop or switch without disturbing a later timer. */
  undo(added: TimeEntry | null, stopped: TimeEntry | null): void {
    const changed = this.#db.transaction((tx) => {
      const ids: string[] = [];
      if (added) {
        const row = requireEntry(tx, added.id);
        if (!isDeepStrictEqual(toEntry(row), added))
          throw new TaskError('That time entry has changed since.');
        tx.delete(timeEntries).where(eq(timeEntries.id, added.id)).run();
        ids.push(added.taskId);
      }
      if (stopped) {
        const row = requireEntry(tx, stopped.id);
        if (!isDeepStrictEqual(toEntry(row), stopped))
          throw new TaskError('That time entry has changed since.');
        if (runningRow(tx)) throw new TaskError('Another timer is running.');
        tx.update(timeEntries)
          .set({ endedAt: null })
          .where(eq(timeEntries.id, stopped.id))
          .run();
        ids.push(stopped.taskId);
      }
      return ids;
    });
    this.#emit(changed);
  }

  #check(times: { startedAt: string; endedAt: string | null }): void {
    const problem = timeEntryProblem(times, this.#now());
    if (problem) throw new TaskError(problem);
  }
}

/** One spelling per moment (`…00.000Z`), so entries sort by time as text. */
const canonical = (iso: string) => new Date(iso).toISOString();

function runningRow(tx: Tx): EntryRow | undefined {
  return tx.select().from(timeEntries).where(isNull(timeEntries.endedAt)).get();
}

function requireEntry(tx: Tx, id: string): EntryRow {
  const row = tx.select().from(timeEntries).where(eq(timeEntries.id, id)).get();
  if (!row) throw new TaskError('Time entry not found');
  return row;
}

/**
 * Ends a running entry at `at`. A start later than `at` (the clock went back)
 * gets an end a moment after it, so every entry ends after it starts.
 */
function stopRow(tx: Tx, row: EntryRow, at: string): EntryRow {
  const end =
    Date.parse(at) > Date.parse(row.startedAt)
      ? at
      : new Date(Date.parse(row.startedAt) + 1).toISOString();
  tx.update(timeEntries)
    .set({ endedAt: end })
    .where(and(eq(timeEntries.id, row.id), isNull(timeEntries.endedAt)))
    .run();
  return { ...row, endedAt: end };
}
