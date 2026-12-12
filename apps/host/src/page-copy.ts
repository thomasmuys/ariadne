import { createHash } from 'node:crypto';
import type { Page, PageCopyUndo } from '@ariadne/contracts';
import type { WorkspaceDb } from './db/index.ts';
import { copyDatabaseSettings } from './databases/duplicate.ts';
import type { RowPropertyStore } from './databases/properties.ts';
import { copiedValues } from './databases/row-copy.ts';
import {
  childrenOf,
  PageError,
  requireLive,
  subtreeIn,
  toPage,
} from './page-rows.ts';
import { indexAt } from './page-positions.ts';
import type { PageStore } from './pages.ts';
import type { TaskStore } from './tasks/store.ts';
import { taskCopies } from './templates.ts';

/** Keep a bounded record even when the branch holds thousands of rows. */
function branchHash(ids: Iterable<string>) {
  return createHash('sha256')
    .update([...ids].sort().join(','))
    .digest('hex');
}

export function copyUndo(
  ids: Iterable<string>,
  tasks: TaskStore,
  taskIds: string[],
): PageCopyUndo {
  return {
    branch: branchHash(ids),
    tasks: taskIds.map((id) => ({ id, updatedAt: tasks.get(id).updatedAt })),
  };
}

/** A page tree and the tasks its chips name are copied or undone together. */
export function pageCopies(db: WorkspaceDb, pages: PageStore) {
  function together<T>(tasks: TaskStore, work: () => T) {
    return pages.hold(() => tasks.hold(() => db.transaction(work)));
  }

  function duplicate(
    id: string,
    tasks: TaskStore,
    rows?: RowPropertyStore,
    origin?: unknown,
  ) {
    return together(tasks, () => {
      const source = requireLive(db, id);
      const all = pages.list();
      const byId = new Map(all.map((page) => [page.id, page]));
      const children = childrenOf(all);
      const ids = new Map<string, string>();
      const copies = taskCopies(tasks, source.projectId, origin);
      const databases: Page[] = [];
      // Capture the tree before inserting anything. Parents come first,
      // with their children in position order, even for a very deep tree.
      for (const old of subtreeIn(id, children)) {
        const page = byId.get(old)!;
        const parent = old === id ? page.parentId : ids.get(page.parentId!)!;
        const title =
          old === id
            ? `${(page.title || 'Untitled').slice(0, 495)} copy`
            : page.title;
        const made = pages.create(parent, title, origin, source.projectId);
        ids.set(old, made.id);
        if (page.icon) pages.setIcon(made.id, page.icon, origin);
        if (page.isTemplate) pages.setTemplate(made.id, true, origin);
        if (page.isDatabase) {
          pages.setDatabase(made.id, true, origin);
          databases.push(page);
        }
        copies.copyBody(pages, old, made.id);
      }
      const root = ids.get(id)!;
      pages.move(
        root,
        source.parentId,
        indexAt(db, source, source) + 1,
        origin,
      );
      // A copied row keeps its values. A copied database gets its own
      // columns and views, with links between its rows remapped to the copies.
      if (source.parentId && byId.get(source.parentId)?.isDatabase) {
        const values = copiedValues(db, source.parentId, [id], [root]);
        if (values.length) rows?.setValues(values, origin);
      }
      databases.forEach((database) => {
        const own = children.get(database.id) ?? [];
        const local = new Map(
          [database.id, ...own].map((key) => [key, ids.get(key)!]),
        );
        const values = copyDatabaseSettings(db, database.id, own, local);
        if (values.length) rows?.setValues(values, origin);
      });
      return {
        page: toPage(requireLive(db, root), byId.get(id)!.isDatabase),
        undo: copyUndo(ids.values(), tasks, copies.ids()),
      };
    });
  }

  function undo(id: string, tasks: TaskStore, copy: PageCopyUndo) {
    return together(tasks, () => {
      const all = pages.list();
      const present = all.some((page) => page.id === id);
      if (present && branchHash(subtreeIn(id, childrenOf(all))) !== copy.branch)
        throw new PageError(
          'The subpages have changed. Check the page before moving it to the trash.',
        );
      const deleted = present ? pages.delete(id) : [];
      if (copy.tasks.length) {
        const copied = new Map(
          copy.tasks.map((task) => [task.id, task.updatedAt]),
        );
        const live = tasks.list();
        // Keep tasks edited, used elsewhere or given subtasks since the copy.
        const parents = new Set(live.map((task) => task.parentId));
        const safe = live.filter(
          (task) =>
            copied.get(task.id) === task.updatedAt &&
            !parents.has(task.id) &&
            !pages.taskMentions(task.id).length,
        );
        if (safe.length) tasks.trash.put(safe.map((task) => task.id));
      }
      return deleted;
    });
  }

  return { duplicate, undo };
}
