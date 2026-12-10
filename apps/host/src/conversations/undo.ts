import type { WorkspaceDb } from '../db/index.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import type { PageStore } from '../pages.ts';
import { RpcError } from '../rpc.ts';
import type { TaskStore } from '../tasks/store.ts';
import { sameValue, type TaskChange, type Undo } from './changes.ts';

export interface UndoStores {
  db: WorkspaceDb;
  pages: PageStore;
  tasks: TaskStore;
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
      restoreTasks(stores, undo.tasks);
      return;
  }
}

/**
 * Puts back each field the update changed that still holds what the update
 * set, all or nothing, in the order the changes give.
 */
function restoreTasks({ db, tasks }: UndoStores, changes: TaskChange[]): void {
  tasks.hold(() =>
    db.transaction(() => {
      for (const { id, before, after } of changes) {
        const now = tasks.get(id);
        const still = <K extends keyof typeof before>(key: K) =>
          key in before && sameValue(now[key], after[key]);
        const fields = {
          ...(still('priority') ? { priority: before.priority } : {}),
          ...(still('dueDate') ? { dueDate: before.dueDate } : {}),
          ...(still('labels') ? { labels: before.labels } : {}),
          ...(still('kind') ? { kind: before.kind } : {}),
          ...(still('parentId') ? { parentId: before.parentId } : {}),
          // A parent brings its project: going back out takes back that too.
          ...(still('projectId') ? { projectId: before.projectId } : {}),
        };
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
