import * as Y from 'yjs';
import { toMarkdown } from './markdown.ts';
import type { PageStore } from './pages.ts';
import type { TaskStore } from './tasks/store.ts';

/**
 * A stored document (a page or a task description, as its Yjs state) as
 * Markdown, as agents read it. Chips show the current titles of the pages
 * and tasks they point at.
 */
export function storedMarkdown(
  state: Uint8Array,
  stores: { pages: Pick<PageStore, 'list'>; tasks: Pick<TaskStore, 'list'> },
): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    const titles = new Map(
      stores.pages.list().map((page) => [page.id, page.title]),
    );
    const tasks = new Map(stores.tasks.list().map((task) => [task.id, task]));
    return toMarkdown(
      doc,
      (id) => titles.get(id),
      (id) => tasks.get(id),
    );
  } finally {
    doc.destroy();
  }
}
