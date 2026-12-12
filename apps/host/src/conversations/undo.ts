import type { BrowserSites } from '../browser/history-rpc.ts';
import type { ArtifactStore } from '../artifacts/store.ts';
import type { MailAgent } from '../mail/agent.ts';
import { removeThread, type CommentStore } from '../comments.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { ActorOrigin, AGENT_ORIGIN, USER_ORIGIN } from '../origins.ts';
import type { PageStore } from '../pages.ts';
import { RpcError } from '../rpc.ts';
import type { TaskStore } from '../tasks/store.ts';
import { restoreTasks } from '../tasks/task-undo.ts';
import { htmlHash, type Undo } from './changes.ts';
import {
  isDatabaseUndo,
  undoDatabase,
  type DatabaseUndo,
} from './database-changes.ts';
import type { Databases } from '../databases/databases.ts';
import {
  isSharedFileUndo,
  undoSharedFile,
  type SharedFileUndo,
  type SharedFileUndoer,
} from './shared-file-changes.ts';

export interface UndoStores {
  browserSites?: BrowserSites | undefined;
  db: WorkspaceDb;
  pages: PageStore;
  /** Databases, for the chat's changes to rows and properties. */
  databases?: Databases | undefined;
  tasks: TaskStore;
  artifacts: ArtifactStore;
  comments: CommentStore;
  /** Mail, for the chat's mail changes; they can't be undone without it. */
  mail?: MailAgent | undefined;
  /** Projects' shared files, for the chat's changes to them. */
  sharedFiles?: SharedFileUndoer | undefined;
}

/** A stored change to take back: the page or task, and what undoes it. */
export interface StoredChange {
  targetId: string;
  undo: Undo;
}

/**
 * Takes back stored changes, each once: a second press while mail moves
 * back finds nothing to do. A change already undone stays as it is.
 */
export function changeUndoer(
  stores: UndoStores,
  store: {
    change(id: number): StoredChange & { messageId: number; undone: boolean };
    markUndone(id: number): void;
  },
): (changeId: number) => Promise<{ messageId: number }> {
  const undoing = new Set<number>();
  return async (changeId) => {
    const change = store.change(changeId);
    if (change.undone || undoing.has(changeId)) return change;
    undoing.add(changeId);
    try {
      await undoChange(stores, change);
      store.markUndone(changeId);
    } finally {
      undoing.delete(changeId);
    }
    return change;
  };
}

/**
 * Takes back one change a reply made, and only that: a title or task field
 * someone changed again since stays as they left it. Like the chat's own
 * changes, it is made as an agent's change, so every window hears of it and
 * an open editor can redo it with Ctrl+Z.
 */
export function undoChange(
  stores: UndoStores,
  change: StoredChange,
): void | Promise<void> {
  try {
    const { undo } = change;
    if (undo.kind === 'bookmark-removed' || undo.kind === 'top-site-hidden') {
      const sites = stores.browserSites;
      if (!sites)
        throw new RpcError('bad_request', 'browser data is unavailable');
      if (undo.kind === 'bookmark-removed')
        sites.bookmarks.restore(undo.bookmark);
      else if (sites.topSites.hiddenAt(change.targetId) === undo.hiddenAt)
        sites.restore([change.targetId]);
      return;
    }
    if (isDatabaseUndo(undo)) return undoDatabase(stores, undo);
    if (isSharedFileUndo(undo))
      return undoSharedFile(stores.sharedFiles, change.targetId, undo).catch(
        couldNot,
      );
    // Only mail waits, on its server.
    return undoOne(stores, change.targetId, undo)?.catch(couldNot);
  } catch (error) {
    couldNot(error);
  }
}

/** Says what stopped an undo in words for the user. */
function couldNot(error: unknown): never {
  if (error instanceof RpcError)
    throw new RpcError(
      'bad_request',
      `Could not undo that: ${error.message.replace(/\.?$/, '.')}`,
    );
  throw error;
}

function undoOne(
  stores: UndoStores,
  id: string,
  undo: Exclude<
    Undo,
    | DatabaseUndo
    | SharedFileUndo
    | { kind: 'bookmark-removed' | 'top-site-hidden' }
  >,
): void | Promise<void> {
  if (isMailUndo(undo)) return undoMail(stores.mail, id, undo);
  switch (undo.kind) {
    case 'page-created':
    case 'page-duplicated':
    case 'page-moved':
    case 'page-edited':
    case 'page-renamed':
      undoPage(stores, id, undo);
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
  { pages, tasks }: UndoStores,
  id: string,
  undo: Extract<Undo, { kind: `page-${string}` }>,
): void {
  switch (undo.kind) {
    case 'page-duplicated':
      pages.copies.undo(id, tasks, undo.copy);
      return;
    case 'page-moved': {
      const page = pages.list().find((p) => p.id === id);
      if (
        page?.parentId === undo.movedParent &&
        page.projectId === undo.movedProject &&
        page.position === undo.position
      )
        pages.move(id, undo.parentId, undo.index, AGENT_ORIGIN, undo.projectId);
      return;
    }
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

/**
 * Takes back a mail change: a move goes back to the inbox while the
 * server still has it, read mail is read again, a reply draft is as it
 * was, and a new draft goes unless the user changed it since.
 */
type MailUndo = Extract<Undo, { kind: `mail-${string}` }>;

function isMailUndo(undo: Undo): undo is MailUndo {
  return undo.kind.startsWith('mail-');
}

function undoMail(
  mail: MailAgent | undefined,
  id: string,
  undo: MailUndo,
): void | Promise<void> {
  if (!mail) throw new RpcError('bad_request', 'mail is not available');
  switch (undo.kind) {
    case 'mail-moved':
      return mail.undoMove(undo.id);
    case 'mail-unread':
      mail.markRead(undo.ids);
      return;
    case 'mail-snoozed':
      mail.restoreSnooze(undo.id, undo.before);
      return;
    case 'mail-reply-drafted':
      mail.restoreDraft(undo, undo.written);
      return;
    case 'mail-draft-created': {
      const draft = mail.findDraft(id);
      // Already sent or discarded is as good as undone.
      if (!draft) return;
      if (draft.updatedAt !== undo.updatedAt)
        throw new RpcError(
          'bad_request',
          'you changed that draft since. Discard it in the Mail view instead',
        );
      mail.deleteDraft(id);
      return;
    }
  }
}
