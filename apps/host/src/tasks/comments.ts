import type { TaskActivityEntry, TaskActor } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import type { WorkspaceDb } from '../db/index.ts';
import { taskComments } from '../db/task-activity-schema.ts';
import { toMarkdown } from '../markdown/write.ts';
import { actorOf } from '../origins.ts';
import type { TaskActivityLog } from './activity/log.ts';
import { requireTask } from './store/queries.ts';
import { now, TaskError, type Tx } from './store/rows.ts';

type CommentRow = typeof taskComments.$inferSelect;

/**
 * The words of a comment as a clean Yjs state. Refuses a state Yjs cannot
 * read and one with nothing in it, such as an empty paragraph.
 */
/**
 * True when both are the same writer. Agents the user connected themselves
 * share one identity (no run), so they can change each other's comments.
 */
function sameActor(a: TaskActor, b: TaskActor): boolean {
  if (a.kind !== 'agent' || b.kind !== 'agent') return a.kind === b.kind;
  return a.name === b.name && a.runId === b.runId;
}

function commentWords(state: Uint8Array): Buffer {
  const doc = new Y.Doc();
  try {
    try {
      Y.applyUpdate(doc, state);
    } catch {
      throw new TaskError('That comment could not be read');
    }
    if (!toMarkdown(doc).trim())
      throw new TaskError('Write something in the comment first');
    return Buffer.from(Y.encodeStateAsUpdate(doc));
  } finally {
    doc.destroy();
  }
}

/**
 * Comments on tasks. Each is the words of a `commented` entry in the
 * task's activity, which names its author and when it was written. Only its
 * author may edit, delete or restore it: the user from the app, an agent
 * run or the assistant through their tools. A comment is changed only while
 * its task is out of the trash.
 */
export class TaskComments {
  readonly #db: WorkspaceDb;
  readonly #changed: (origin: unknown) => void;
  readonly #activity: TaskActivityLog;

  constructor(
    db: WorkspaceDb,
    changed: (origin: unknown) => void,
    activity: TaskActivityLog,
  ) {
    this.#db = db;
    this.#changed = changed;
    this.#activity = activity;
  }

  /** Comments `state` on task `taskId` as `origin`. Returns its entry. */
  add(taskId: string, state: Uint8Array, origin: unknown): TaskActivityEntry {
    const words = commentWords(state);
    const entry = this.#db.transaction((tx) => {
      requireTask(tx, taskId);
      const entryId = this.#activity.write(
        tx,
        taskId,
        { kind: 'commented', changes: [] },
        origin,
      );
      // Only changes join an earlier entry; a comment always has its own.
      if (entryId === undefined) throw new Error('No entry for the comment');
      tx.insert(taskComments)
        .values({ id: randomUUID(), taskId, entryId, state: words })
        .run();
      return this.#entry(tx, entryId);
    });
    this.#changed(origin);
    return entry;
  }

  /** Replaces comment `id`'s words with `state`. */
  edit(id: string, state: Uint8Array, origin: unknown): TaskActivityEntry {
    const words = commentWords(state);
    return this.#change(id, origin, (row) => {
      if (row.deletedAt) throw new TaskError('That comment was deleted');
      if (row.state?.equals(words)) return undefined;
      return { state: words, editedAt: now() };
    });
  }

  /** Deletes comment `id`'s words; its entry stays, saying so. */
  delete(id: string, origin: unknown): TaskActivityEntry {
    return this.#change(id, origin, (row) =>
      row.deletedAt ? undefined : { state: null, deletedAt: now() },
    );
  }

  /** Puts words `state` back in deleted comment `id`, undoing the delete. */
  restore(id: string, state: Uint8Array, origin: unknown): TaskActivityEntry {
    const words = commentWords(state);
    return this.#change(id, origin, (row) => {
      if (!row.deletedAt) throw new TaskError('That comment was not deleted');
      return { state: words, deletedAt: null };
    });
  }

  /** Comment `id`'s entry, wherever its task is, or undefined. */
  find(id: string): TaskActivityEntry | undefined {
    const row = this.#row(this.#db, id);
    return row && this.#activity.entry(this.#db, row.entryId);
  }

  /**
   * Writes what `set` makes of comment `id`, if anything, once `origin` is
   * known to be its author, and returns its entry as it then stands.
   */
  #change(
    id: string,
    origin: unknown,
    set: (row: CommentRow) => Partial<CommentRow> | undefined,
  ): TaskActivityEntry {
    const { entry, changed } = this.#db.transaction((tx) => {
      const row = this.#row(tx, id);
      if (!row) throw new TaskError('Comment not found');
      requireTask(tx, row.taskId);
      const before = this.#entry(tx, row.entryId);
      if (!sameActor(before.actor, actorOf(origin)))
        throw new TaskError('Only whoever wrote a comment can change it');
      const values = set(row);
      if (!values) return { entry: before, changed: false };
      tx.update(taskComments).set(values).where(eq(taskComments.id, id)).run();
      return { entry: this.#entry(tx, row.entryId), changed: true };
    });
    if (changed) this.#changed(origin);
    return entry;
  }

  #row(tx: Pick<Tx, 'select'>, id: string): CommentRow | undefined {
    return tx.select().from(taskComments).where(eq(taskComments.id, id)).get();
  }

  #entry(tx: Tx, entryId: number): TaskActivityEntry {
    const entry = this.#activity.entry(tx, entryId);
    if (!entry) throw new TaskError('Comment not found');
    return entry;
  }
}
