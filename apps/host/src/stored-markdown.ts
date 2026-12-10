import * as Y from 'yjs';
import type { TitleOf } from './markdown/chips.ts';
import { toMarkdown } from './markdown/write.ts';
import type { PageStore } from './pages.ts';
import { labelNames } from './tasks/label-names.ts';
import type { TaskStore } from './tasks/store.ts';

/**
 * A stored document (a page or a task description, as its Yjs state) as
 * Markdown, as agents read it. Chips show the current titles of the pages,
 * tasks, conversations and mail they point at, and tasks blocks name their label.
 */
export function storedMarkdown(
  state: Uint8Array,
  stores: {
    pages: Pick<PageStore, 'list'>;
    tasks: Pick<TaskStore, 'list' | 'labels'>;
    conversationTitle?: TitleOf | undefined;
    mailSubject?: TitleOf | undefined;
  },
): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    const titles = new Map(
      stores.pages.list().map((page) => [page.id, page.title]),
    );
    const tasks = new Map(stores.tasks.list().map((task) => [task.id, task]));
    return toMarkdown(doc, {
      titleOf: (id) => titles.get(id),
      taskOf: (id) => tasks.get(id),
      conversationOf: stores.conversationTitle,
      mailOf: stores.mailSubject,
      labels: labelNames(stores.tasks),
    });
  } finally {
    doc.destroy();
  }
}
