import {
  MAX_TEMPLATE_TASKS,
  PAGE_CONTENT_FIELD,
  STARTER_TEMPLATES,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { fromMarkdown } from './markdown/parse.ts';
import { toMarkdown } from './markdown/write.ts';
import { ProjectStore } from './projects.ts';
import { PageError, PageStore, type PageChange } from './pages.ts';
import { TaskStore, type TaskChange } from './tasks/store.ts';
import { TASK_MENTION_NODE } from './page-links.ts';
import { TemplateService } from './templates.ts';

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let templates: TemplateService;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  templates = new TemplateService(database.db, pages, tasks);
});
afterEach(() => {
  pages.flushHistory();
  database.close();
});

function docOf(state: Uint8Array): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return doc;
}

/** Writes Markdown and then `chips` (task ids) as paragraphs into a page. */
function write(id: string, markdown: string, chips: string[] = []): void {
  const doc = docOf(pages.load(id));
  const before = Y.encodeStateVector(doc);
  const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
  content.insert(content.length, fromMarkdown(markdown));
  for (const taskId of chips) {
    const chip = new Y.XmlElement(TASK_MENTION_NODE);
    chip.setAttribute('taskId', taskId);
    chip.setAttribute('key', 'T-0');
    chip.setAttribute('title', 'old');
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText('Do '), chip]);
    content.insert(content.length, [paragraph]);
  }
  pages.applyUpdate(id, Y.encodeStateAsUpdate(doc, before));
  doc.destroy();
}

/** The task chips in a page, as [taskId, key, title]. */
function chipsIn(id: string): string[][] {
  const doc = docOf(pages.load(id));
  const out: string[][] = [];
  const walk = (node: Y.XmlFragment | Y.XmlElement): void => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === TASK_MENTION_NODE) {
        out.push(
          ['taskId', 'key', 'title'].map((a) => String(child.getAttribute(a))),
        );
      } else walk(child);
    }
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  doc.destroy();
  return out;
}

const markdownOf = (id: string) => {
  const doc = docOf(pages.load(id));
  const text = toMarkdown(doc);
  doc.destroy();
  return text;
};

describe('duplicating a page tree', () => {
  it('copies a branch next to its source, sharing one fresh task across its pages, and undoes it together', () => {
    const project = new ProjectStore(database.db, pages, tasks).create('Game');
    const folder = pages.create(null, 'Plans', undefined, project.id);
    const plan = pages.create(folder.id, 'Release');
    pages.setIcon(plan.id, '🚀');
    pages.create(folder.id, 'Later');
    const first = pages.create(plan.id, 'First');
    pages.create(plan.id, 'Second');
    const nested = pages.create(first.id, 'Nested');
    pages.setTemplate(nested.id, true);
    pages.delete(pages.create(plan.id, 'Gone').id);
    const task = tasks.create('Pack', 'done');
    write(plan.id, 'Launch', [task.id]);
    write(nested.id, 'Inventory', [task.id]);
    const changes: string[] = [];
    pages.onChange((c) => {
      if (c.kind === 'tree') changes.push('pages');
    });
    tasks.onChange((c) => {
      if (c.kind === 'list') changes.push('tasks');
    });
    const { page, undo } = pages.copies.duplicate(plan.id, tasks);
    const taskIds = undo.tasks.map((task) => task.id);
    expect(changes.sort()).toEqual(['pages', 'tasks']);
    expect(page).toMatchObject({
      title: 'Release copy',
      icon: '🚀',
      parentId: folder.id,
      projectId: project.id,
    });
    const children = (id: string) =>
      pages.list().filter((p) => p.parentId === id);
    expect(children(folder.id).map((p) => p.title)).toEqual([
      'Release',
      'Release copy',
      'Later',
    ]);
    expect(children(page.id).map((p) => p.title)).toEqual(['First', 'Second']);
    const [leaf] = children(children(page.id)[0]!.id);
    expect(leaf).toMatchObject({
      title: 'Nested',
      isTemplate: true,
      projectId: project.id,
    });
    expect(pages.search('Inventory').map((p) => p.id)).toContain(leaf!.id);
    expect(taskIds).toHaveLength(1);
    expect(tasks.get(taskIds[0]!)).toMatchObject({
      title: 'Pack',
      status: 'todo',
      projectId: project.id,
    });
    expect(chipsIn(page.id)[0]?.[0]).toBe(taskIds[0]);
    expect(chipsIn(leaf!.id)[0]?.[0]).toBe(taskIds[0]);
    expect(chipsIn(nested.id)[0]?.[0]).toBe(task.id);
    expect(pages.copies.undo(page.id, tasks, undo)).toHaveLength(4);
    expect(children(folder.id).map((p) => p.id)).not.toContain(page.id);
    expect(tasks.list().map((t) => t.id)).toEqual([task.id]);
    expect(tasks.trash.list()[0]?.id).toBe(taskIds[0]);
  });

  it('undo still takes back unused tasks when the copy was already trashed', () => {
    const page = pages.create(null, 'Plan');
    write(page.id, 'Tasks', [tasks.create('Pack').id, tasks.create('Send').id]);
    const copy = pages.copies.duplicate(page.id, tasks);
    pages.delete(copy.page.id);
    const [pack, send] = copy.undo.tasks;
    write(page.id, 'Keep this task', [pack!.id]);
    expect(pages.copies.undo(copy.page.id, tasks, copy.undo)).toEqual([]);
    expect(tasks.trash.list().map((task) => task.id)).toEqual([send!.id]);
    expect(tasks.get(pack!.id).title).toBe('Pack');
  });

  it('keeps the suffix within the title limit and refuses a trashed source', () => {
    const page = pages.create(null, 'x'.repeat(500));
    expect(pages.copies.duplicate(page.id, tasks).page.title).toBe(
      'x'.repeat(495) + ' copy',
    );
    pages.delete(page.id);
    expect(() => pages.copies.duplicate(page.id, tasks)).toThrow(PageError);
  });

  it('rolls back earlier pages and tasks when a later subpage fails', () => {
    const page = pages.create(null, 'Plan');
    const child = pages.create(page.id, 'Child');
    write(page.id, 'Start', [tasks.create('Write').id]);
    const load = pages.load.bind(pages);
    vi.spyOn(pages, 'load').mockImplementation((id) => {
      if (id === child.id) throw new Error('Could not read');
      return load(id);
    });
    const heard = vi.fn();
    pages.onChange(heard);
    tasks.onChange(heard);
    expect(() => pages.copies.duplicate(page.id, tasks)).toThrow(
      'Could not read',
    );
    expect(heard).not.toHaveBeenCalled();
    expect(pages.list()).toHaveLength(2);
    expect(tasks.list()).toHaveLength(1);
  });
});

describe('PageStore templates', () => {
  it('marks pages as templates and back', () => {
    const page = pages.create(null, 'Plan');
    expect(page.isTemplate).toBe(false);
    expect(pages.setTemplate(page.id, true).isTemplate).toBe(true);
    expect(pages.list()[0]?.isTemplate).toBe(true);
    expect(pages.setTemplate(page.id, false).isTemplate).toBe(false);
    expect(() => pages.setTemplate(crypto.randomUUID(), true)).toThrow(
      PageError,
    );
  });
});

describe('TemplateService', () => {
  it('copies a template page with its title and content', () => {
    const template = pages.create(null, 'Weekly review');
    write(template.id, '## Wins\n- **Shipped** it\n\nNext week');
    pages.setTemplate(template.id, true);
    const parent = pages.create(null, 'Reviews');

    const { page, tasksCreated } = templates.create(
      { kind: 'page', id: template.id },
      parent.id,
    );
    expect(page).toMatchObject({
      title: 'Weekly review',
      parentId: parent.id,
      isTemplate: false,
    });
    expect(tasksCreated).toBe(0);
    expect(markdownOf(page.id)).toBe(markdownOf(template.id));
    // The copy is searchable like any saved page.
    expect(pages.search('shipped').map((hit) => hit.id)).toContain(page.id);
  });

  it("gives the new page its template's icon", () => {
    const template = pages.create(null, 'Bug');
    pages.setTemplate(template.id, true);
    pages.setIcon(template.id, '🐞');
    const { page } = templates.create({ kind: 'page', id: template.id }, null);
    expect(page.icon).toBe('🐞');
    expect(pages.list().find((p) => p.id === page.id)?.icon).toBe('🐞');
  });

  it('leaves edits that were deleted in the template out of the copy', () => {
    const template = pages.create(null, 'T');
    write(template.id, 'secret draft');
    const doc = docOf(pages.load(template.id));
    const before = Y.encodeStateVector(doc);
    const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
    content.delete(0, content.length);
    content.insert(0, fromMarkdown('clean'));
    pages.applyUpdate(template.id, Y.encodeStateAsUpdate(doc, before));
    pages.setTemplate(template.id, true);

    const { page } = templates.create({ kind: 'page', id: template.id }, null);
    const state = Buffer.from(pages.load(page.id)).toString('latin1');
    expect(state).toContain('clean');
    expect(state).not.toContain('secret');
  });

  it('gives the new page its own copy of each task the template mentions', () => {
    const write1 = tasks.create('Write the pitch', 'done');
    const desc = new Y.Doc();
    desc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, fromMarkdown('Short.'));
    tasks.applyUpdate(write1.id, Y.encodeStateAsUpdate(desc));
    const gone = tasks.create('Gone');
    tasks.delete(gone.id);

    const template = pages.create(null, 'GDD');
    write(template.id, '# Plan', [write1.id, write1.id, gone.id]);
    pages.setTemplate(template.id, true);

    const { page, tasksCreated } = templates.create(
      { kind: 'page', id: template.id },
      null,
    );
    expect(tasksCreated).toBe(1);
    const copy = tasks.list().find((task) => task.id !== write1.id);
    expect(copy).toMatchObject({ title: 'Write the pitch', status: 'todo' });
    // Both chips for the same task point at the one copy; a chip for a
    // deleted task stays as it was.
    expect(chipsIn(page.id)).toEqual([
      [copy!.id, copy!.key, 'Write the pitch'],
      [copy!.id, copy!.key, 'Write the pitch'],
      [gone.id, 'T-0', 'old'],
    ]);
    // The template still points at the original.
    expect(chipsIn(template.id)[0]?.[0]).toBe(write1.id);
    const copied = docOf(tasks.load(copy!.id));
    expect(toMarkdown(copied)).toBe('Short.');
  });

  it('refuses pages that are not templates, and too many tasks, changing nothing', () => {
    const plain = pages.create(null, 'Plain');
    expect(() =>
      templates.create({ kind: 'page', id: plain.id }, null),
    ).toThrow(/not a template/);

    const many = Array.from({ length: MAX_TEMPLATE_TASKS + 1 }, (_, i) =>
      tasks.create(`Task ${i}`),
    );
    const big = pages.create(null, 'Big');
    write(
      big.id,
      'x',
      many.map((task) => task.id),
    );
    pages.setTemplate(big.id, true);
    expect(() => templates.create({ kind: 'page', id: big.id }, null)).toThrow(
      PageError,
    );
    expect(pages.list()).toHaveLength(2);
    expect(tasks.list()).toHaveLength(MAX_TEMPLATE_TASKS + 1);
  });

  it('rolls back the page and tasks when a step fails', () => {
    const task = tasks.create('A');
    const template = pages.create(null, 'T');
    write(template.id, 'x', [task.id]);
    pages.setTemplate(template.id, true);
    expect(() =>
      templates.create({ kind: 'page', id: template.id }, crypto.randomUUID()),
    ).toThrow(PageError);
    expect(pages.list()).toHaveLength(1);
    expect(tasks.list()).toHaveLength(1);
  });

  it('rolls back half-made pages and tasks and tells no one', () => {
    const task = tasks.create('A');
    const template = pages.create(null, 'T');
    write(template.id, 'x', [task.id]);
    pages.setTemplate(template.id, true);
    const heard: unknown[] = [];
    pages.onChange((change) => heard.push(change));
    tasks.onChange((change) => heard.push(change));
    // Fails after the page and the task copy were created.
    vi.spyOn(tasks, 'load').mockImplementation(() => {
      throw new Error('disk on fire');
    });
    expect(() =>
      templates.create({ kind: 'page', id: template.id }, null),
    ).toThrow('disk on fire');
    vi.restoreAllMocks();
    expect(pages.list()).toHaveLength(1);
    expect(tasks.list()).toHaveLength(1);
    expect(heard).toEqual([]);
  });

  it('sends one tree and one task list change after it commits', () => {
    const heard: string[] = [];
    pages.onChange((change) => heard.push(`page ${change.kind}`));
    tasks.onChange((change) => heard.push(`task ${change.kind}`));
    templates.create({ kind: 'starter', id: 'bug-report' }, null);
    expect(heard).toEqual([
      'task list',
      'page tree',
      'page update',
      'page mentions',
    ]);
  });

  it('creates each starter with its tasks', () => {
    const changes: (PageChange | TaskChange)[] = [];
    pages.onChange((change) => changes.push(change));
    tasks.onChange((change) => changes.push(change));

    for (const starter of STARTER_TEMPLATES) {
      const { page } = templates.create(
        { kind: 'starter', id: starter.id },
        null,
      );
      expect(page.title).toBe(starter.title);
      expect(markdownOf(page.id)).toMatch(/^#|^\*\*/);
    }
    const [gdd, , bug] = pages.list();
    const gddChips = chipsIn(gdd!.id);
    expect(gddChips.map((chip) => chip[2])).toEqual([
      'Write the pitch',
      'Prototype the core loop',
      'Collect art references',
    ]);
    expect(gddChips.map((chip) => chip[1])).toEqual(['T-1', 'T-2', 'T-3']);
    expect(markdownOf(gdd!.id)).toContain('## Core loop');
    expect(chipsIn(bug!.id)).toHaveLength(2);
    expect(tasks.list()).toHaveLength(5);
    // Every client hears about it, the one that asked included.
    expect(changes.every((change) => change.origin === undefined)).toBe(true);
  });
});
