import {
  ACTIVITY_PAGE,
  ActivityTaskRef,
  TaskActivityChange,
  TaskActor,
  type TaskActivityEntry,
  type TaskActivityKind,
  type TaskComment,
} from '@ariadne/contracts';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { WorkspaceDb } from '../../db/index.ts';
import { taskActivity } from '../../db/task-activity-schema.ts';
import { commentsOf } from './comment-rows.ts';
import { actorOf } from '../../origins.ts';
import { now, type Tx } from '../store/rows.ts';
import { diffSnapshots, mergeChanges } from './diff.ts';
import { blankSnapshot, snapshotTasks, type TaskSnapshot } from './snapshot.ts';

/** What one entry says, before it is stored. */
interface NewEntry {
  kind: TaskActivityKind;
  changes: TaskActivityChange[];
  repeatOf?: ActivityTaskRef | undefined;
}

/** The entry an action already wrote for a task, which its later changes join. */
interface Written {
  id: number;
  actor: string;
  kind: TaskActivityKind;
}

const Stored = z.object({
  actor: TaskActor,
  repeatOf: ActivityTaskRef.nullable(),
});

/** The changes of an entry that read as this version knows them. */
function readChanges(stored: unknown): TaskActivityChange[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((change: unknown) => {
    const read = TaskActivityChange.safeParse(change);
    return read.success ? [read.data] : [];
  });
}

type Row = typeof taskActivity.$inferSelect;

/** An entry as stored, or nothing when this version cannot read it. */
function readEntry(
  row: Row,
  comments: ReadonlyMap<number, TaskComment>,
): TaskActivityEntry[] {
  const stored = Stored.safeParse(row);
  if (!stored.success) {
    console.warn(`[host] task activity ${row.id} cannot be read`);
    return [];
  }
  const comment = comments.get(row.id);
  // A comment's entry means nothing without it.
  if (row.kind === 'commented' && !comment) return [];
  return [
    {
      ...row,
      ...stored.data,
      changes: readChanges(row.changes),
      ...(comment ? { comment } : {}),
    },
  ];
}

/** Tasks as they were before a change, for `TaskActivityLog.record`. */
export type Watched = Map<string, TaskSnapshot>;

/**
 * Every task's activity: who changed what, and when. One action (a call
 * to the store, or work run through `action`) writes at most one entry per
 * task, however many fields and steps it took: a bulk change, an undo, a
 * restore. Entries are written in the transaction of the change itself.
 */
export class TaskActivityLog {
  readonly #db: WorkspaceDb;
  /** The entries the action under way wrote, by task. */
  #action: Map<string, Written> | undefined;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** Runs `work` as one action: its changes to a task make one entry. */
  action<T>(work: () => T): T {
    if (this.#action) return work();
    this.#action = new Map();
    try {
      return work();
    } finally {
      this.#action = undefined;
    }
  }

  /** The tasks `ids` as they are, to `record` what a change does to them. */
  watch(tx: Tx, ids: Iterable<string>): Watched {
    return snapshotTasks(tx, ids);
  }

  /**
   * Runs `change`, which touches tasks `ids`, and writes what it did to
   * them as `origin`.
   */
  around<T>(
    tx: Tx,
    ids: Iterable<string>,
    origin: unknown,
    change: () => T,
  ): T {
    const before = this.watch(tx, ids);
    const result = change();
    this.record(tx, before, origin);
    return result;
  }

  /** Writes what changed on each task `before` holds, as `origin`. */
  record(tx: Tx, before: Watched, origin: unknown): void {
    this.recordMove(tx, before, new Map(), origin);
  }

  /**
   * Writes what a move did, as `record`, and the copies finishing repeating
   * tasks made (`copiedFrom`, by copy): the copy notes the task it repeats,
   * and that task says which copy took its repeat over.
   */
  recordMove(
    tx: Tx,
    before: Watched,
    copiedFrom: ReadonlyMap<string, string>,
    origin: unknown,
  ): void {
    const after = snapshotTasks(tx, [...before.keys(), ...copiedFrom.keys()]);
    const copyOf = new Map<string, ActivityTaskRef>();
    for (const [copy, original] of copiedFrom) {
      const ref = after.get(copy)?.ref;
      if (ref) copyOf.set(original, ref);
    }
    for (const [id, was] of before) {
      const task = after.get(id);
      if (!task) continue;
      const copy = copyOf.get(id);
      const changes = copy
        ? [
            ...diffSnapshots(was, task).filter((c) => c.field !== 'repeat'),
            { field: 'repeatedAs' as const, task: copy },
          ]
        : diffSnapshots(was, task);
      if (changes.length > 0)
        this.write(tx, id, { kind: 'changed', changes }, origin);
    }
    const repeats = new Map<string, ActivityTaskRef>();
    for (const [copy, original] of copiedFrom) {
      const ref = after.get(original)?.ref ?? before.get(original)?.ref;
      if (ref) repeats.set(copy, ref);
    }
    if (copiedFrom.size > 0)
      this.created(tx, [...copiedFrom.keys()], origin, repeats);
  }

  /**
   * Notes tasks `ids` were made, with what they were made with. A copy a
   * repeating task left says which task it repeats.
   */
  created(
    tx: Tx,
    ids: readonly string[],
    origin: unknown,
    repeatOf?: ReadonlyMap<string, ActivityTaskRef>,
  ): void {
    for (const [id, task] of snapshotTasks(tx, ids)) {
      const changes = diffSnapshots(blankSnapshot(task), task);
      this.write(
        tx,
        id,
        { kind: 'created', changes, repeatOf: repeatOf?.get(id) },
        origin,
      );
    }
  }

  /** Notes tasks `ids` went to the trash, or came back from it. */
  moved(
    tx: Tx,
    ids: readonly string[],
    kind: 'trashed' | 'restored',
    origin: unknown,
  ): void {
    for (const id of ids) this.write(tx, id, { kind, changes: [] }, origin);
  }

  /**
   * Adds an entry, or joins the one the action under way wrote for the
   * task, by the same actor. Returns the new entry's id, if it added one.
   */
  write(
    tx: Tx,
    taskId: string,
    entry: NewEntry,
    origin: unknown,
  ): number | undefined {
    const actor = actorOf(origin);
    const key = JSON.stringify(actor);
    const earlier = this.#action?.get(taskId);
    if (
      earlier?.actor === key &&
      entry.kind === 'changed' &&
      (earlier.kind === 'changed' || earlier.kind === 'created') &&
      this.#join(tx, taskId, earlier, entry.changes)
    )
      return undefined;
    const [row] = tx
      .insert(taskActivity)
      .values({
        taskId,
        at: now(),
        actor,
        kind: entry.kind,
        changes: entry.changes,
        repeatOf: entry.repeatOf ?? null,
      })
      .returning({ id: taskActivity.id })
      .all();
    if (row)
      this.#action?.set(taskId, { id: row.id, actor: key, kind: entry.kind });
    return row?.id;
  }

  /**
   * Adds `changes` to entry `earlier`, dropping a change entry they cancel
   * out. False when the entry is gone (its transaction rolled back).
   */
  #join(
    tx: Tx,
    taskId: string,
    earlier: Written,
    changes: TaskActivityChange[],
  ): boolean {
    // The task too: a rolled-back entry's id is given out again.
    const row = tx
      .select({ changes: taskActivity.changes })
      .from(taskActivity)
      .where(
        and(eq(taskActivity.id, earlier.id), eq(taskActivity.taskId, taskId)),
      )
      .get();
    if (!row) return false;
    const merged = mergeChanges(readChanges(row.changes), changes);
    if (merged.length === 0 && earlier.kind === 'changed')
      tx.delete(taskActivity).where(eq(taskActivity.id, earlier.id)).run();
    else
      tx.update(taskActivity)
        .set({ changes: merged })
        .where(eq(taskActivity.id, earlier.id))
        .run();
    return true;
  }

  /**
   * Task `taskId`'s entries, newest first: the latest `limit`, or those
   * before entry `before`. A change this version cannot read (a newer
   * field) is left out of its entry, and an entry whose author it cannot
   * read is left out.
   */
  list(
    taskId: string,
    { before, limit = ACTIVITY_PAGE }: { before?: number; limit?: number } = {},
  ): { entries: TaskActivityEntry[]; more: boolean } {
    const rows = this.#db
      .select()
      .from(taskActivity)
      .where(
        and(
          eq(taskActivity.taskId, taskId),
          before === undefined ? undefined : lt(taskActivity.id, before),
        ),
      )
      .orderBy(desc(taskActivity.id))
      .limit(limit + 1)
      .all();
    const shown = rows.slice(0, limit);
    const comments = commentsOf(this.#db, shown);
    const entries = shown.flatMap((row) => readEntry(row, comments));
    return { entries, more: rows.length > limit };
  }

  /** Entry `id`, if it is there and can be read. */
  entry(tx: Tx, id: number): TaskActivityEntry | undefined {
    const row = tx
      .select()
      .from(taskActivity)
      .where(eq(taskActivity.id, id))
      .get();
    return row && readEntry(row, commentsOf(tx, [row]))[0];
  }

  /** Deletes the entries of tasks deleted for good. */
  forget(tx: Tx, ids: readonly string[]): void {
    if (ids.length > 0)
      tx.delete(taskActivity)
        .where(inArray(taskActivity.taskId, [...ids]))
        .run();
  }
}
