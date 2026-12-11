import type { ArtifactStore } from '../artifacts/store.ts';
import { removeThread, type CommentStore } from '../comments.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { ActorOrigin, AGENT_ORIGIN, USER_ORIGIN } from '../origins.ts';
import type { PageStore } from '../pages.ts';
import { RpcError } from '../rpc.ts';
import type { TaskStore } from '../tasks/store.ts';
import { restoreTasks } from '../tasks/task-undo.ts';
import { htmlHash, type Undo } from './changes.ts';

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
  switch (undo.kind) {
    case 'page-created':
    case 'page-edited':
    case 'page-renamed':
      undoPage(stores.pages, id, undo);
      return;
    case 'task-created':
    case 'task-updated':
    case 'task-comment-added':
      undoTask(stores, id, undo);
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

function undoPage(
  pages: PageStore,
  id: string,
  undo: Extract<Undo, { kind: `page-${string}` }>,
): void {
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
  }
}

function undoTask(
  stores: UndoStores,
  id: string,
  undo: Extract<Undo, { kind: `task-${string}` }>,
): void {
  const { tasks } = stores;
  switch (undo.kind) {
    case 'task-created':
      if (tasks.list().some((t) => t.id === id)) tasks.delete(id, USER_ORIGIN);
      return;
    case 'task-updated':
      // The user takes it back: their task activity says so.
      restoreTasks(stores, {
        changes: undo.tasks,
        copies: undo.copies ?? [],
        origin: USER_ORIGIN,
      });
      return;
    case 'task-comment-added': {
      // Its author deletes it; already deleted is as good as undone.
      const entry = tasks.comments.find(undo.commentId);
      if (entry?.comment && !entry.comment.deletedAt)
        tasks.comments.delete(undo.commentId, new ActorOrigin(entry.actor));
      return;
    }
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
