import * as Y from 'yjs';
import type { TitleOf } from './markdown/chips.ts';
import type { LabelNames } from './markdown/tasks-block.ts';
import { toMarkdown } from './markdown/write.ts';
import type { PageStore } from './pages.ts';
import type { TaskStore } from './tasks/store.ts';

/**
 * A stored document (a page or a task description, as its Yjs state) as
 * Markdown, as agents read it. Chips show the current titles of the pages,
 * tasks and conversations they point at, and tasks blocks name their label.
 */
export function storedMarkdown(
  state: Uint8Array,
  stores: {
    pages: Pick<PageStore, 'list'>;
    tasks: Pick<TaskStore, 'list' | 'labels' | 'findLabel'>;
    conversationTitle?: TitleOf | undefined;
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
      labels: labelNames(stores.tasks),
    });
  } finally {
    doc.destroy();
  }
}

/** The workspace's task labels both ways, for tasks blocks in Markdown. */
export function labelNames(
  tasks: Pick<TaskStore, 'labels' | 'findLabel'>,
): LabelNames {
  let names: Map<string, string> | undefined;
  return {
    idOf: (name) => tasks.findLabel(name)?.id,
    nameOf: (id) => {
      names ??= new Map(tasks.labels().map((label) => [label.id, label.name]));
      return names.get(id);
    },
  };
}
