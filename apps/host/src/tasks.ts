import type { Task, TaskStatus } from '@ariadne/contracts';
import { asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import { taskDocs, tasks, workspaceMeta } from './db/schema.ts';
import { RpcError } from './rpc.ts';

/** A request the client got wrong, such as a missing task. */
export class TaskError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

type TaskRow = typeof tasks.$inferSelect;

/** A change to tasks, for telling clients. `origin` made it and is not told. */
export type TaskChange =
  | { kind: 'list'; origin: unknown }
  | { kind: 'description'; id: string; update: Uint8Array; origin: unknown };

const NEXT_NUMBER_KEY = 'next_task_number';
const STATUS_ORDER: Record<TaskStatus, number> = { todo: 0, doing: 1, done: 2 };
const now = () => new Date().toISOString();

function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    key: `T-${row.number}`,
    title: row.title,
    status: row.status,
    position: row.position,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

type Tx = Pick<WorkspaceDb, 'select' | 'insert' | 'update' | 'delete'>;

/** Tasks and their descriptions, stored in the workspace database. */
export class TaskStore {
  #db: WorkspaceDb;
  #listeners = new Set<(change: TaskChange) => void>();

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** Calls `listener` after every committed change. Returns an unsubscribe. */
  onChange(listener: (change: TaskChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Changes held back by `hold`, sent once its work commits. */
  #held: TaskChange[] | undefined;

  /**
   * Runs `work` and sends the changes it makes only once it returns, so
   * listeners never hear of changes an outer transaction rolls back. Repeated
   * list changes are sent once.
   */
  hold<T>(work: () => T): T {
    if (this.#held) return work();
    const held: TaskChange[] = [];
    this.#held = held;
    let result: T;
    try {
      result = work();
    } finally {
      this.#held = undefined;
    }
    const seen = new Set<string>();
    for (const change of held) {
      if (change.kind !== 'list') this.#emit(change);
      else if (!seen.has(change.kind)) {
        seen.add(change.kind);
        this.#emit(change);
      }
    }
    return result;
  }

  #emit(change: TaskChange): void {
    if (this.#held) {
      this.#held.push(change);
      return;
    }
    for (const listener of this.#listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[host] task change listener failed', error);
      }
    }
  }

  /** Every task, ordered by status (todo, doing, done) then position. */
  list(): Task[] {
    return this.#db
      .select()
      .from(tasks)
      .all()
      .sort(
        (a, b) =>
          STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
          a.position - b.position,
      )
      .map(toTask);
  }

  get(id: string): Task {
    return toTask(this.#require(id));
  }

  create(title: string, status: TaskStatus = 'todo', origin?: unknown): Task {
    const task = this.#db.transaction((tx) => {
      const number = this.#takeNumber(tx);
      const row: TaskRow = {
        id: randomUUID(),
        number,
        title,
        status,
        position: this.#column(status, tx).length,
        createdAt: now(),
        updatedAt: now(),
      };
      tx.insert(tasks).values(row).run();
      tx.insert(taskDocs)
        .values({
          taskId: row.id,
          state: Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())),
        })
        .run();
      return toTask(row);
    });
    this.#emit({ kind: 'list', origin });
    return task;
  }

  rename(id: string, title: string, origin?: unknown): Task {
    const row = this.#db
      .update(tasks)
      .set({ title, updatedAt: now() })
      .where(eq(tasks.id, id))
      .returning()
      .get();
    if (!row) throw new TaskError('Task not found');
    this.#emit({ kind: 'list', origin });
    return toTask(row);
  }

  /**
   * Moves a task to `index` within `status`, renumbering the column it left
   * and the one it joined. Returns every task whose status or position changed.
   */
  move(
    id: string,
    status: TaskStatus,
    index: number,
    origin?: unknown,
  ): Task[] {
    const changed = this.#db.transaction((tx) => {
      const task = this.#require(id, tx);
      const target = this.#column(status, tx).filter((row) => row.id !== id);
      target.splice(Math.min(index, target.length), 0, { ...task, status });
      const changed: Task[] = [];
      const renumber = (rows: TaskRow[], column: TaskStatus) => {
        rows.forEach((row, position) => {
          // The moved task is compared with where it was, not where it goes.
          const was = row.id === id ? task : row;
          if (was.position === position && was.status === column) return;
          const updatedAt = now();
          tx.update(tasks)
            .set({ status: column, position, updatedAt })
            .where(eq(tasks.id, row.id))
            .run();
          changed.push(toTask({ ...row, status: column, position, updatedAt }));
        });
      };
      if (task.status !== status) {
        renumber(
          this.#column(task.status, tx).filter((row) => row.id !== id),
          task.status,
        );
      }
      renumber(target, status);
      return changed;
    });
    // Dropping a task back where it was changes nothing to tell anyone.
    if (changed.length > 0) this.#emit({ kind: 'list', origin });
    return changed;
  }

  delete(id: string, origin?: unknown): string {
    this.#db.transaction((tx) => {
      const task = this.#require(id, tx);
      // The description goes with it (foreign key cascade).
      tx.delete(tasks).where(eq(tasks.id, id)).run();
      this.#column(task.status, tx).forEach((row, position) => {
        if (row.position !== position) {
          tx.update(tasks)
            .set({ position, updatedAt: now() })
            .where(eq(tasks.id, row.id))
            .run();
        }
      });
    });
    this.#emit({ kind: 'list', origin });
    return id;
  }

  /** The description's merged Yjs state. */
  load(id: string): Uint8Array {
    const doc = this.#db
      .select({ state: taskDocs.state })
      .from(taskDocs)
      .where(eq(taskDocs.taskId, id))
      .get();
    if (!doc) throw new TaskError('Task not found');
    return new Uint8Array(doc.state);
  }

  /** Merges an update from an editor into the stored description. */
  applyUpdate(id: string, update: Uint8Array, origin?: unknown): string {
    const updatedAt = this.#db.transaction((tx) => {
      const stored = tx
        .select({ state: taskDocs.state })
        .from(taskDocs)
        .where(eq(taskDocs.taskId, id))
        .get();
      if (!stored) throw new TaskError('Task not found');
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, new Uint8Array(stored.state));
        try {
          Y.applyUpdate(doc, update);
        } catch {
          throw new TaskError('Not a valid Yjs update');
        }
        const updatedAt = now();
        tx.update(taskDocs)
          .set({ state: Buffer.from(Y.encodeStateAsUpdate(doc)) })
          .where(eq(taskDocs.taskId, id))
          .run();
        tx.update(tasks).set({ updatedAt }).where(eq(tasks.id, id)).run();
        return updatedAt;
      } finally {
        doc.destroy();
      }
    });
    this.#emit({ kind: 'description', id, update, origin });
    return updatedAt;
  }

  /** The tasks with `status`, in order. */
  #column(status: TaskStatus, tx: Tx = this.#db): TaskRow[] {
    return tx
      .select()
      .from(tasks)
      .where(eq(tasks.status, status))
      .orderBy(asc(tasks.position))
      .all();
  }

  /** The next task number. Kept in a counter, so a deleted key never returns. */
  #takeNumber(tx: Tx): number {
    const stored = tx
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, NEXT_NUMBER_KEY))
      .get();
    const number = stored ? Number(stored.value) : 1;
    tx.insert(workspaceMeta)
      .values({ key: NEXT_NUMBER_KEY, value: String(number + 1) })
      .onConflictDoUpdate({
        target: workspaceMeta.key,
        set: { value: String(number + 1) },
      })
      .run();
    return number;
  }

  #require(id: string, tx: Tx = this.#db): TaskRow {
    const row = tx.select().from(tasks).where(eq(tasks.id, id)).get();
    if (!row) throw new TaskError('Task not found');
    return row;
  }
}
