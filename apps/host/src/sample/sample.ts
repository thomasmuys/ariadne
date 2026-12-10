import {
  PAGE_CONTENT_FIELD,
  TASKS_BLOCK_LINK,
  type SampleContent,
  type Task,
} from '@ariadne/contracts';
import { addDays } from '@ariadne/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import * as Y from 'yjs';
import { z } from 'zod';
import { DAILY_PARENT_KEY, DailyNotes } from '../daily.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { dailyNotes, workspaceMeta } from '../db/schema.ts';
import { pageLinkMarkdown, taskLinkMarkdown } from '../markdown/chips.ts';
import { fromMarkdown } from '../markdown/parse.ts';
import { editPage } from '../page-edit.ts';
import type { Workspace } from '../workspace.ts';
import {
  SAMPLE_PAGES,
  SAMPLE_PROJECT,
  SAMPLE_SPRINT,
  SAMPLE_TASKS,
  sampleDailyNote,
  type SampleLinks,
  type SamplePageKey,
  type SampleTaskKey,
} from './content.ts';

/** Where the workspace remembers what the sample added. */
const RECORD_KEY = 'sample_content';

/**
 * Everything the sample added, by id. `holders` are pages it made only to
 * hold its own (the Daily notes page); they go only while nothing else is
 * inside them.
 */
const SampleRecord = z.object({
  projectId: z.string(),
  startPageId: z.string(),
  pages: z.array(z.string()),
  holders: z.array(z.string()),
  tasks: z.array(z.string()),
  sprints: z.array(z.string()),
});
type SampleRecord = z.infer<typeof SampleRecord>;

type Stores = Pick<Workspace, 'pages' | 'tasks' | 'projects' | 'templates'>;

/** Replaces a document's whole content with `markdown`. */
function writeContent(doc: Y.Doc, markdown: string): void {
  const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
  content.delete(0, content.length);
  content.insert(0, fromMarkdown(markdown));
}

/**
 * Sample content: a demo project with linked pages, tasks across statuses,
 * a sprint and a daily note, made in one step and removed in one step. The
 * workspace remembers each id it made, so removing it never touches the
 * user's own work beside it.
 */
export class SampleService {
  #db: WorkspaceDb;
  #stores: Stores;

  constructor(db: WorkspaceDb, stores: Stores) {
    this.#db = db;
    this.#stores = stores;
  }

  get(): SampleContent | null {
    const record = this.#record();
    return record
      ? { projectId: record.projectId, startPageId: record.startPageId }
      : null;
  }

  /**
   * Adds the sample: its project first, then everything else in one
   * transaction, so clients hear about the pages and tasks once they are
   * all there. A failure takes the project away again.
   */
  add(
    today: string,
    dailyNote: { date: string; title: string },
  ): SampleContent {
    // Added from another window meanwhile: that one is the answer.
    const existing = this.get();
    if (existing) return existing;
    const { pages, tasks, projects } = this.#stores;
    const project = projects.create(SAMPLE_PROJECT.name, SAMPLE_PROJECT.icon);
    try {
      projects.update(project.id, { color: SAMPLE_PROJECT.color });
      const record = pages.hold(() =>
        tasks.hold(() =>
          this.#db.transaction(() => {
            const made = this.#fill(project.id, today, dailyNote);
            this.#save(made);
            return made;
          }),
        ),
      );
      return { projectId: record.projectId, startPageId: record.startPageId };
    } catch (error) {
      projects.delete(project.id);
      throw error;
    }
  }

  /**
   * Deletes everything the sample added, for good, whatever was changed in
   * it. Pages the user put inside a sample page move to the top level (or
   * stay in the trash, out of it), and the user's tasks inside a sample
   * task stay. Returns false when there
   * was nothing to remove.
   */
  remove(): boolean {
    const record = this.#record();
    if (!record) return false;
    const { pages, tasks, projects } = this.#stores;
    pages.hold(() =>
      tasks.hold(() =>
        this.#db.transaction(() => {
          const sample = new Set(record.tasks);
          for (const task of tasks.list()) {
            if (sample.has(task.id)) tasks.delete(task.id);
          }
          const sprints = new Set(record.sprints);
          for (const sprint of tasks.sprints.list()) {
            if (sprints.has(sprint.id)) tasks.sprints.delete(sprint.id);
          }
          this.#deletePages(record);
        }),
      ),
    );
    // After the commit: a project tells clients about itself at once.
    if (projects.list().some((p) => p.id === record.projectId)) {
      projects.delete(record.projectId);
    }
    // Last, so a removal stopped midway can run again and finish.
    this.#db
      .delete(workspaceMeta)
      .where(eq(workspaceMeta.key, RECORD_KEY))
      .run();
    return true;
  }

  #deletePages(record: SampleRecord): void {
    const { pages } = this.#stores;
    const sample = new Set(record.pages);
    const live = pages.list();
    // The user's own pages inside sample ones stay, at the top level.
    for (const page of live) {
      if (
        !sample.has(page.id) &&
        page.parentId !== null &&
        sample.has(page.parentId)
      ) {
        pages.move(page.id, null, Number.MAX_SAFE_INTEGER);
      }
    }
    const holders = record.holders.filter(
      (id) =>
        !live.some((page) => page.parentId === id && !sample.has(page.id)),
    );
    const gone = new Set([...sample, ...holders]);
    // Trash the outermost pages; the ones inside go along.
    for (const page of live) {
      if (gone.has(page.id) && !(page.parentId && gone.has(page.parentId))) {
        pages.delete(page.id);
      }
    }
    // The user's pages in the trash inside sample ones stay there too.
    pages.trash.detachFrom(gone);
    // Then delete them for good, with any the user had trashed already.
    pages.trash.empty([...gone]);
    // The Daily notes page is made again when a note needs it.
    if (holders.length > 0) {
      this.#db
        .delete(workspaceMeta)
        .where(
          and(
            eq(workspaceMeta.key, DAILY_PARENT_KEY),
            inArray(workspaceMeta.value, holders),
          ),
        )
        .run();
    }
  }

  /** Makes the sample's items and returns their ids. */
  #fill(
    projectId: string,
    today: string,
    dailyNote: { date: string; title: string },
  ): SampleRecord {
    const { pages, tasks } = this.#stores;
    const sprint = tasks.sprints.create({
      name: SAMPLE_SPRINT.name,
      startDate: today,
      endDate: addDays(today, SAMPLE_SPRINT.days - 1),
    });
    const madeTasks = this.#addTasks(projectId, today, sprint.id);
    const madePages = new Map<SamplePageKey, string>();
    for (const page of SAMPLE_PAGES) {
      const parent = page.parent ? madePages.get(page.parent) : undefined;
      const made = pages.create(
        parent ?? null,
        page.title,
        undefined,
        projectId,
      );
      pages.setIcon(made.id, page.icon);
      madePages.set(page.key, made.id);
    }
    const daily = this.#addDailyNote(dailyNote);
    const links = this.#links(projectId, madeTasks, madePages, daily);
    for (const page of SAMPLE_PAGES) {
      editPage(pages, links.pageId(page.key), (doc) =>
        writeContent(doc, page.markdown(links)),
      );
    }
    for (const task of SAMPLE_TASKS) {
      const { description } = task;
      if (!description) continue;
      tasks.writeDescription(links.taskOf(task.key).id, (doc) =>
        writeContent(doc, description(links)),
      );
    }
    if (daily) {
      editPage(pages, daily.pageId, (doc) =>
        writeContent(doc, sampleDailyNote(links)),
      );
    }
    return {
      projectId,
      startPageId: links.pageId('start'),
      pages: [...madePages.values(), ...(daily ? [daily.pageId] : [])],
      holders: daily?.holders ?? [],
      tasks: [...madeTasks.values()].map((task) => task.id),
      sprints: [sprint.id],
    };
  }

  #addTasks(
    projectId: string,
    today: string,
    sprintId: string,
  ): Map<SampleTaskKey, Task> {
    const { tasks } = this.#stores;
    const made = new Map<SampleTaskKey, Task>();
    const id = (key: SampleTaskKey) => {
      const task = made.get(key);
      if (!task) throw new Error(`Sample task ${key} comes too early`);
      return task.id;
    };
    for (const task of SAMPLE_TASKS) {
      const created = tasks.add(task.title, {
        status: task.status,
        priority: task.priority,
        kind: task.kind,
        ...(task.parent ? { parentId: id(task.parent) } : { projectId }),
        dueDate:
          task.dueIn === undefined ? undefined : addDays(today, task.dueIn),
      });
      made.set(
        task.key,
        task.inSprint || task.blockedBy
          ? tasks.setFields(created.id, {
              ...(task.inSprint ? { sprintId } : {}),
              ...(task.blockedBy ? { blockedBy: [id(task.blockedBy)] } : {}),
            })
          : created,
      );
    }
    return made;
  }

  /**
   * The sample's daily note, unless that day has or had one. Returns it
   * and the Daily notes page when that was made for it.
   */
  #addDailyNote(note: {
    date: string;
    title: string;
  }): { pageId: string; holders: string[] } | undefined {
    const { pages, tasks, templates } = this.#stores;
    // That day has a note of the user's, maybe in the trash: leave it be.
    const taken = this.#db
      .select({ pageId: dailyNotes.pageId })
      .from(dailyNotes)
      .where(eq(dailyNotes.date, note.date))
      .get();
    if (taken) return undefined;
    const before = new Set(pages.list().map((page) => page.id));
    const daily = new DailyNotes(this.#db, pages, tasks, templates);
    const { page, created } = daily.open(note.date, note.title);
    if (!created) return undefined;
    const holders = pages
      .list()
      .filter((p) => !before.has(p.id) && p.id !== page.id)
      .map((p) => p.id);
    return { pageId: page.id, holders };
  }

  #links(
    projectId: string,
    tasks: Map<SampleTaskKey, Task>,
    pages: Map<SamplePageKey, string>,
    daily: { pageId: string } | undefined,
  ): SampleLinks & {
    pageId(key: SamplePageKey): string;
    taskOf(key: SampleTaskKey): Task;
  } {
    const pageId = (key: SamplePageKey) => {
      const id = pages.get(key);
      if (!id) throw new Error(`Sample page ${key} is missing`);
      return id;
    };
    const taskOf = (key: SampleTaskKey) => {
      const task = tasks.get(key);
      if (!task) throw new Error(`Sample task ${key} is missing`);
      return task;
    };
    const titleOf = (key: SamplePageKey) =>
      SAMPLE_PAGES.find((page) => page.key === key)?.title ?? '';
    return {
      pageId,
      taskOf,
      page: (key) => pageLinkMarkdown(pageId(key), titleOf(key)),
      task: (key) => taskLinkMarkdown(taskOf(key).id, taskOf(key)),
      board: `[Task board](${TASKS_BLOCK_LINK}?layout=board&project=${projectId})`,
      daily:
        daily &&
        pageLinkMarkdown(
          daily.pageId,
          this.#stores.pages.list().find((p) => p.id === daily.pageId)?.title ??
            '',
        ),
    };
  }

  #record(): SampleRecord | undefined {
    const row = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, RECORD_KEY))
      .get();
    if (!row) return undefined;
    try {
      return SampleRecord.parse(JSON.parse(row.value));
    } catch (error) {
      console.error('[host] the sample content record cannot be read', error);
      return undefined;
    }
  }

  #save(record: SampleRecord): void {
    const value = JSON.stringify(record);
    this.#db
      .insert(workspaceMeta)
      .values({ key: RECORD_KEY, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
  }
}
