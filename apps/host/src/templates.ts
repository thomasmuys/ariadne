import {
  PAGE_CONTENT_FIELD,
  STARTER_TEMPLATES,
  TaskId,
  type Page,
  type StarterTemplateId,
  type Task,
  type TemplateRef,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import { fromMarkdown } from './markdown/parse.ts';
import { TASK_MENTION_NODE } from './page-links.ts';
import { PageError, type PageStore } from './pages.ts';
import type { TaskStore } from './tasks/store.ts';

/** Most tasks one new page may copy from its template. */
export const MAX_TEMPLATE_TASKS = 50;

/** A starter's content as Markdown, and the tasks it comes with. */
interface Starter {
  markdown: string;
  tasks: string[];
}

const STARTERS: Record<StarterTemplateId, Starter> = {
  'game-design-doc': {
    markdown: [
      '## Pitch',
      'One or two sentences: what the player does and why it is fun.',
      '## Core loop',
      '1. What the player does second to second',
      '2. What that earns them',
      '3. What they spend it on',
      '## Player and platform',
      '- Who it is for:',
      '- Platforms:',
      '- Session length:',
      '## Mechanics',
      '- ',
      '## World and story',
      'Setting, tone and the main characters.',
      '## Art and audio',
      'Look and feel, with references.',
      '## Scope',
      '- Must have:',
      '- Nice to have:',
      '- Out of scope:',
      '## Open questions',
      '- ',
    ].join('\n'),
    tasks: [
      'Write the pitch',
      'Prototype the core loop',
      'Collect art references',
    ],
  },
  'meeting-notes': {
    markdown: [
      '**Date:** ',
      '',
      '**Attendees:** ',
      '## Agenda',
      '- ',
      '## Notes',
      '- ',
      '## Decisions',
      '- ',
      '## Action items',
      '- ',
    ].join('\n'),
    tasks: [],
  },
  'bug-report': {
    markdown: [
      '## What happened',
      'What you did and what you saw.',
      '## What should have happened',
      'What you expected instead.',
      '## Steps to reproduce',
      '1. ',
      '## Environment',
      '- Version:',
      '- OS:',
      '## Notes',
      'Logs, screenshots and anything tried so far.',
    ].join('\n'),
    tasks: ['Reproduce the bug', 'Fix the bug and add a test'],
  },
  'daily-note': {
    markdown: ['## Plan', '- ', '## Notes', '- '].join('\n'),
    tasks: [],
  },
};

/** A chip for `task`, as the editor stores it. */
function taskChip(task: Task): Y.XmlElement {
  const chip = new Y.XmlElement(TASK_MENTION_NODE);
  chip.setAttribute('taskId', task.id);
  chip.setAttribute('key', task.key);
  chip.setAttribute('title', task.title);
  return chip;
}

/** A bullet list with one task chip per item. */
function taskList(tasks: Task[]): Y.XmlElement {
  const list = new Y.XmlElement('bulletList');
  list.insert(
    0,
    tasks.map((task) => {
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.insert(0, [taskChip(task)]);
      const item = new Y.XmlElement('listItem');
      item.insert(0, [paragraph]);
      return item;
    }),
  );
  return list;
}

/** The task chips in a document, outermost first. */
function taskChips(doc: Y.Doc): Y.XmlElement[] {
  const chips: Y.XmlElement[] = [];
  const walk = (node: Y.XmlFragment | Y.XmlElement): void => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === TASK_MENTION_NODE) chips.push(child);
      else walk(child);
    }
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return chips;
}

/**
 * A fresh document with a copy of `state`'s content and none of its history,
 * so a copy does not carry what was deleted from the original.
 */
function copyContent(state: Uint8Array): Y.Doc {
  const source = new Y.Doc();
  try {
    Y.applyUpdate(source, state);
    const copy = new Y.Doc();
    const blocks = source
      .getXmlFragment(PAGE_CONTENT_FIELD)
      .toArray()
      .map((block) => block.clone() as Y.XmlElement | Y.XmlText);
    copy.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks);
    return copy;
  } finally {
    source.destroy();
  }
}

/**
 * Creates pages from templates: a page marked as a template, or one of the
 * starters. Tasks the template mentions are copied, so each new page gets
 * its own.
 */
export class TemplateService {
  #db: WorkspaceDb;
  #pages: PageStore;
  #tasks: TaskStore;

  constructor(db: WorkspaceDb, pages: PageStore, tasks: TaskStore) {
    this.#db = db;
    this.#pages = pages;
    this.#tasks = tasks;
  }

  /**
   * Creates a page from `template` at the end of `parentId`, with the
   * template's title unless given `title`, at the top level of `projectId`
   * when there is no parent; the copied tasks join the page's project.
   * Everything happens in one
   * transaction. Changes carry no origin, so every client hears about the new
   * page and tasks, the one that asked included.
   */
  create(
    template: TemplateRef,
    parentId: string | null,
    title?: string,
    projectId: string | null = null,
  ): { page: Page; tasksCreated: number } {
    // Clients hear about the page and tasks only once they are committed.
    return this.#pages.hold(() =>
      this.#tasks.hold(() =>
        this.#db.transaction(() =>
          template.kind === 'starter'
            ? this.#fromStarter(template.id, parentId, title, projectId)
            : this.#fromPage(template.id, parentId, title, projectId),
        ),
      ),
    );
  }

  #fromStarter(
    id: StarterTemplateId,
    parentId: string | null,
    name: string | undefined,
    projectId: string | null,
  ) {
    const title =
      name ?? STARTER_TEMPLATES.find((s) => s.id === id)?.title ?? '';
    const starter = STARTERS[id];
    const page = this.#pages.create(parentId, title, undefined, projectId);
    const tasks = starter.tasks.map((task) =>
      this.#tasks.create(task, 'todo', undefined, {
        projectId: page.projectId,
      }),
    );
    const doc = new Y.Doc();
    try {
      const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
      content.insert(0, fromMarkdown(starter.markdown));
      if (tasks.length > 0) {
        content.insert(content.length, [
          ...fromMarkdown('## Tasks'),
          taskList(tasks),
        ]);
      }
      this.#pages.applyUpdate(page.id, Y.encodeStateAsUpdate(doc));
    } finally {
      doc.destroy();
    }
    return { page, tasksCreated: tasks.length };
  }

  #fromPage(
    id: string,
    parentId: string | null,
    title: string | undefined,
    projectId: string | null,
  ) {
    const template = this.#pages.list().find((page) => page.id === id);
    if (!template) throw new PageError('Page not found');
    if (!template.isTemplate)
      throw new PageError('That page is not a template');
    const doc = copyContent(this.#pages.load(id));
    try {
      const chips = taskChips(doc);
      const ids = [
        ...new Set(
          chips
            .map((chip) => chip.getAttribute('taskId') as unknown)
            .filter((value) => TaskId.safeParse(value).success),
        ),
      ] as string[];
      const known = new Map(this.#tasks.list().map((task) => [task.id, task]));
      const originals = ids.flatMap((taskId) => known.get(taskId) ?? []);
      if (originals.length > MAX_TEMPLATE_TASKS) {
        throw new PageError(
          `A template can bring at most ${MAX_TEMPLATE_TASKS} tasks; this one mentions ${originals.length}.`,
        );
      }
      const created = this.#pages.create(
        parentId,
        title ?? template.title,
        undefined,
        projectId,
      );
      // The new page looks like its template in the tree too.
      const page = template.icon
        ? this.#pages.setIcon(created.id, template.icon)
        : created;
      const copies = new Map<string, Task>();
      for (const original of originals) {
        const copy = this.#tasks.create(original.title, 'todo', undefined, {
          projectId: page.projectId,
        });
        const description = copyContent(this.#tasks.load(original.id));
        try {
          if (description.getXmlFragment(PAGE_CONTENT_FIELD).length > 0) {
            this.#tasks.applyUpdate(
              copy.id,
              Y.encodeStateAsUpdate(description),
            );
          }
        } finally {
          description.destroy();
        }
        copies.set(original.id, copy);
      }
      // Chips for tasks that no longer exist stay as they are.
      doc.transact(() => {
        for (const chip of chips) {
          const copy = copies.get(chip.getAttribute('taskId') as string);
          if (!copy) continue;
          chip.setAttribute('taskId', copy.id);
          chip.setAttribute('key', copy.key);
          chip.setAttribute('title', copy.title);
        }
      });
      this.#pages.applyUpdate(page.id, Y.encodeStateAsUpdate(doc));
      return { page, tasksCreated: copies.size };
    } finally {
      doc.destroy();
    }
  }
}
