import type { ArtifactStore } from '../artifacts/store.ts';
import { removeThread, type CommentStore } from '../comments.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import type { PageStore } from '../pages.ts';
import { RpcError } from '../rpc.ts';
import type { TaskFields, TaskStore } from '../tasks/store.ts';
import { htmlHash, sameValue, type TaskChange, type Undo } from './changes.ts';

export interface UndoStores {
  db: WorkspaceDb;
  pages: PageStore;
  tasks: TaskStore;
  artifacts: ArtifactStore;
  comments: CommentStore;
}

/** A stored change to take back: the page or task, and what undoes it. */
export interface StoredChange {
  targetId: string;
  undo: Undo;
}

/**
 * Takes back one change a reply made, and only that: a title or task field
 * someone changed again since stays as they left it. Like the chat's own
 * changes, it is made as an agent's change, so every window hears of it and
 * an open editor can redo it with Ctrl+Z.
 */
export function undoChange(stores: UndoStores, change: StoredChange): void {
  try {
    undoOne(stores, change.targetId, change.undo);
  } catch (error) {
    if (error instanceof RpcError)
      throw new RpcError(
        'bad_request',
        `Could not undo that: ${error.message.replace(/\.?$/, '.')}`,
      );
    throw error;
  }
}

function undoOne(stores: UndoStores, id: string, undo: Undo): void {
  const { pages, tasks } = stores;
  switch (undo.kind) {
    case 'page-created':
      // Already in the trash is as good as undone.
      if (pages.list().some((p) => p.id === id)) pages.delete(id, AGENT_ORIGIN);
      return;
    case 'page-edited':
      pages.applyUpdate(id, Buffer.from(undo.update, 'base64'), AGENT_ORIGIN);
      return;
    case 'page-renamed': {
      const page = pages.list().find((p) => p.id === id);
      if (!page || page.title === undo.renamed)
        pages.rename(id, undo.title, AGENT_ORIGIN);
      return;
    }
    case 'task-created':
      if (tasks.list().some((t) => t.id === id)) tasks.delete(id, AGENT_ORIGIN);
      return;
    case 'task-updated':
      restoreTasks(stores, undo.tasks, undo.copies ?? []);
      return;
    case 'artifact-created':
    case 'artifact-updated':
      undoArtifact(stores.artifacts, id, undo);
      return;
    case 'comment-added':
    case 'comment-replied':
      undoComment(stores, undo);
      return;
  }
}

/**
 * Deletes a thread the chat started, or a reply it wrote. Not once anyone
 * has written after it: undo would take their words too, or leave them
 * answering nothing. The chat's own later replies can be undone first.
 */
function undoComment(
  { pages, comments }: UndoStores,
  undo: Extract<Undo, { kind: 'comment-added' | 'comment-replied' }>,
): void {
  // Already deleted is as good as undone.
  const thread = comments.find(undo.threadId);
  if (!thread) return;
  const own = undo.kind === 'comment-added' ? undo.threadId : undo.commentId;
  const at = thread.comments.findIndex((c) => c.id === own);
  if (at === -1) return;
  if (at < thread.comments.length - 1)
    throw new RpcError(
      'bad_request',
      'someone wrote in that thread since. Resolve it on the page instead',
    );
  if (undo.kind === 'comment-added') {
    removeThread(pages, comments, thread, AGENT_ORIGIN);
    return;
  }
  comments.delete(undo.commentId, AGENT_ORIGIN);
  // The reply reopened it: close it again.
  if (undo.reopened && !thread.resolvedAt)
    comments.resolve(undo.threadId, true, AGENT_ORIGIN);
}

function undoArtifact(
  artifacts: ArtifactStore,
  id: string,
  undo: Extract<Undo, { kind: 'artifact-created' | 'artifact-updated' }>,
): void {
  if (undo.kind === 'artifact-created') {
    // Pages that embed it say it is gone; already gone is as good as undone.
    artifacts.delete(id);
    return;
  }
  const now = artifacts.find(id);
  if (!now) return;
  // Only what still holds what the update set goes back.
  const html = htmlHash(now.html) === undo.htmlHash;
  const title = now.title === undo.renamed;
  if (html || title)
    artifacts.update(id, {
      ...(html ? { html: undo.html } : {}),
      ...(title ? { title: undo.title } : {}),
    });
}

/** The fields of `before` that `still` hold what the update set. */
function restoredFields(
  before: TaskChange['before'],
  still: (key: keyof TaskChange['before']) => boolean,
  exists: (id: string) => boolean,
): TaskFields {
  return {
    ...(still('priority') ? { priority: before.priority } : {}),
    ...(still('dueDate') ? { dueDate: before.dueDate } : {}),
    ...(still('repeat') ? { repeat: before.repeat } : {}),
    ...(still('labels') ? { labels: before.labels } : {}),
    ...(still('kind') ? { kind: before.kind } : {}),
    ...(still('parentId') ? { parentId: before.parentId } : {}),
    // A parent brings its project: going back out takes back that too.
    ...(still('projectId') ? { projectId: before.projectId } : {}),
    // A blocker deleted since stays gone.
    ...(still('blockedBy')
      ? { blockedBy: before.blockedBy?.filter(exists) }
      : {}),
  };
}

/**
 * Takes off first every blocking link the update added, on every task whose
 * blockers still are what it set, so putting the old links back cannot meet
 * a loop half undone. Returns those tasks.
 */
function unlinkAdded(tasks: TaskStore, changes: TaskChange[]): Set<string> {
  const relinked = new Set<string>();
  for (const { id, before, after } of changes) {
    if (!before.blockedBy || !after.blockedBy) continue;
    const now = tasks.get(id).blockedBy;
    if (!sameValue(now, after.blockedBy)) continue;
    relinked.add(id);
    const kept = now.filter((blocker) => before.blockedBy?.includes(blocker));
    if (kept.length < now.length)
      tasks.setFields(id, { blockedBy: kept }, AGENT_ORIGIN);
  }
  return relinked;
}

/**
 * Puts back each field the update changed that still holds what the update
 * set, all or nothing, in the order the changes give. The copies finished
 * repeating tasks left go first, unless they changed since they were made.
 */
function restoreTasks(
  { db, tasks }: UndoStores,
  changes: TaskChange[],
  copies: readonly string[],
): void {
  const ids = new Set(tasks.list().map((t) => t.id));
  const exists = (id: string) => ids.has(id);
  tasks.hold(() =>
    db.transaction(() => {
      for (const id of copies) {
        const copy = exists(id) ? tasks.get(id) : undefined;
        // Renamed, described, moved or done since: it is the user's now.
        if (copy && copy.updatedAt === copy.createdAt)
          tasks.delete(id, AGENT_ORIGIN);
      }
      const relinked = unlinkAdded(tasks, changes);
      for (const { id, before, after } of changes) {
        const now = tasks.get(id);
        const still = <K extends keyof typeof before>(key: K) =>
          key === 'blockedBy'
            ? relinked.has(id)
            : key in before && sameValue(now[key], after[key]);
        const fields = restoredFields(before, still, exists);
        if (Object.keys(fields).length > 0)
          tasks.setFields(id, fields, AGENT_ORIGIN);
        if (still('title') && before.title !== undefined)
          tasks.rename(id, before.title, AGENT_ORIGIN);
        const status = before.status ?? now.status;
        // Moved to another status, or within its own.
        const moved =
          'status' in before ? still('status') : 'position' in before;
        if (moved)
          tasks.move(id, { status, index: before.position }, AGENT_ORIGIN);
      }
    }),
  );
}
