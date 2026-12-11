import { eq } from 'drizzle-orm';
import * as Y from 'yjs';
import { taskDocs, tasks } from '../../db/schema.ts';
import { now, TaskError, type Tx } from './rows.ts';

/** Task `id`'s description as its merged Yjs state. */
export function loadDescription(tx: Tx, id: string): Uint8Array {
  const doc = tx
    .select({ state: taskDocs.state })
    .from(taskDocs)
    .where(eq(taskDocs.taskId, id))
    .get();
  if (!doc) throw new TaskError('Task not found');
  return new Uint8Array(doc.state);
}

/** Runs `use` on a document holding `state`, thrown away after. */
export function withDoc<T>(state: Uint8Array, use: (doc: Y.Doc) => T): T {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    return use(doc);
  } finally {
    doc.destroy();
  }
}

/**
 * Merges `update` into task `id`'s stored description and marks the task
 * changed. Returns when.
 */
export function mergeDescription(
  tx: Tx,
  id: string,
  update: Uint8Array,
): string {
  const state = withDoc(loadDescription(tx, id), (doc) => {
    try {
      Y.applyUpdate(doc, update);
    } catch {
      throw new TaskError('Not a valid Yjs update');
    }
    return Y.encodeStateAsUpdate(doc);
  });
  const updatedAt = now();
  tx.update(taskDocs)
    .set({ state: Buffer.from(state) })
    .where(eq(taskDocs.taskId, id))
    .run();
  tx.update(tasks).set({ updatedAt }).where(eq(tasks.id, id)).run();
  return updatedAt;
}
