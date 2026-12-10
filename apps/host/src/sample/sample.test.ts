import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import { openWorkspace, type Workspace } from '../workspace.ts';
import { SampleService } from './sample.ts';

let database: OpenedDatabase;
let workspace: Workspace;
let sample: SampleService;

const DAY = { date: '2026-12-09', title: 'Wednesday 9 December' };

beforeEach(() => {
  database = openDatabase(':memory:');
  workspace = openWorkspace(database.db, {});
  sample = new SampleService(database.db, workspace);
});
afterEach(() => {
  workspace.pages.flushHistory();
  database.close();
});

const markdownOf = (id: string) =>
  storedMarkdown(workspace.pages.load(id), workspace);

/** Everything a person would see in the workspace, trash included. */
function everything() {
  return {
    projects: workspace.projects.list(),
    pages: workspace.pages.list(),
    trash: workspace.pages.trash.list(),
    tasks: workspace.tasks.list(),
    sprints: workspace.tasks.sprints.list(),
    labels: workspace.tasks.labels(),
  };
}

describe('sample content', () => {
  it('fills a fresh workspace with a project, pages, tasks, a sprint and a daily note', () => {
    const added = sample.add('2026-12-10', DAY);
    const project = workspace.projects.get(added.projectId);
    expect(project.name).toBe('Lantern Keeper (sample)');

    const tasks = workspace.tasks.list();
    expect(new Set(tasks.map((t) => t.status))).toEqual(
      new Set(['todo', 'doing', 'done']),
    );
    expect(tasks.every((t) => t.projectId === project.id)).toBe(true);
    const epic = tasks.find((t) => t.kind === 'epic');
    expect(tasks.filter((t) => t.parentId === epic?.id)).toHaveLength(3);
    const [sprint] = workspace.tasks.sprints.list();
    expect(sprint).toMatchObject({
      name: 'Sample sprint',
      startDate: '2026-12-10',
      endDate: '2026-12-23',
    });
    expect(tasks.filter((t) => t.sprintId === sprint?.id)).toHaveLength(4);
    expect(tasks.find((t) => t.title.startsWith('Moths'))?.dueDate).toBe(
      '2026-12-12',
    );

    const pages = workspace.pages.list();
    const start = pages.find((p) => p.id === added.startPageId);
    expect(start).toMatchObject({ title: 'Start here', projectId: project.id });
    const levels = pages.find((p) => p.title === 'Level ideas');
    const design = pages.find((p) => p.title === 'Game design doc');
    expect(levels?.parentId).toBe(design?.id);
    // Pages link to each other and to tasks, and the start page shows a board.
    expect(
      workspace.pages.links(design!.id).backlinks.map((p) => p.id),
    ).toContain(levels!.id);
    expect(markdownOf(added.startPageId)).toContain(
      `[Task board](ariadne:tasks?layout=board&project=${project.id})`,
    );
    expect(markdownOf(design!.id)).toMatch(
      /\[T-\d+ Prototype the core loop\]\(ariadne:task\//,
    );

    const [note] = dailyNotes();
    expect(note?.date).toBe('2026-12-09');
    expect(markdownOf(note!.pageId)).toContain('Moths fly to the dimmest');
    expect(markdownOf(note!.pageId)).not.toContain('## Plan\n- \n');
    expect(sample.get()).toEqual({
      projectId: project.id,
      startPageId: added.startPageId,
    });
  });

  it('removes all of it and leaves a fresh workspace empty again', () => {
    const before = everything();
    sample.add('2026-12-10', DAY);
    expect(sample.remove()).toBe(true);
    expect(everything()).toEqual(before);
    expect(dailyNotes()).toEqual([]);
    expect(sample.get()).toBeNull();
    expect(sample.remove()).toBe(false);
    // The Daily notes page it made is forgotten, and made again when needed.
    const meta = database.db.$client
      .prepare(
        "SELECT key FROM workspace_meta WHERE key = 'daily_notes_parent'",
      )
      .all();
    expect(meta).toEqual([]);
  });

  it('can be added again after it was removed', () => {
    sample.add('2026-12-10', DAY);
    sample.remove();
    const again = sample.add('2026-12-11', DAY);
    expect(workspace.projects.list().map((p) => p.id)).toEqual([
      again.projectId,
    ]);
  });

  it('answers with the sample already there instead of adding a second', () => {
    const first = sample.add('2026-12-10', DAY);
    expect(sample.add('2026-12-10', DAY)).toEqual(first);
    expect(workspace.projects.list()).toHaveLength(1);
    expect(workspace.tasks.list()).toHaveLength(8);
  });

  it("keeps the user's own work beside and inside the sample", () => {
    const own = workspace.projects.create('My game');
    const ownPage = workspace.pages.create(null, 'Notes', undefined, own.id);
    const ownTask = workspace.tasks.add('Ship it', { projectId: own.id });
    const added = sample.add('2026-12-10', DAY);
    const design = workspace.pages
      .list()
      .find((p) => p.title === 'Game design doc');
    const inside = workspace.pages.create(design!.id, 'My idea');
    const epic = workspace.tasks.list().find((t) => t.kind === 'epic');
    const subtask = workspace.tasks.add('My subtask', { parentId: epic!.id });
    const inProject = workspace.tasks.add('Also mine', {
      projectId: added.projectId,
    });

    sample.remove();

    expect(workspace.projects.list().map((p) => p.name)).toEqual(['My game']);
    expect(
      workspace.pages
        .list()
        .map((p) => p.title)
        .sort(),
    ).toEqual(['My idea', 'Notes']);
    const idea = workspace.pages.list().find((p) => p.id === inside.id);
    expect(idea).toMatchObject({ parentId: null, projectId: null });
    expect(
      workspace.pages.list().find((p) => p.id === ownPage.id)?.projectId,
    ).toBe(own.id);
    expect(
      workspace.tasks
        .list()
        .map((t) => t.id)
        .sort(),
    ).toEqual([ownTask.id, subtask.id, inProject.id].sort());
    expect(workspace.tasks.get(subtask.id).parentId).toBeNull();
  });

  it('leaves a daily note the user already had for that day', () => {
    const daily = workspace.pages.create(null, 'Mine');
    database.db.$client
      .prepare('INSERT INTO daily_notes (date, page_id) VALUES (?, ?)')
      .run(DAY.date, daily.id);
    sample.add('2026-12-10', DAY);
    expect(markdownOf(daily.id)).toBe('');
    expect(markdownOf(sample.get()!.startPageId)).not.toContain('daily note');
    sample.remove();
    expect(workspace.pages.list().map((p) => p.title)).toEqual(['Mine']);
  });

  it('keeps the Daily notes page once the user has notes of their own in it', () => {
    sample.add('2026-12-10', DAY);
    const parent = workspace.pages
      .list()
      .find((p) => p.title === 'Daily notes');
    const mine = workspace.pages.create(parent!.id, 'Thursday 10 December');
    sample.remove();
    expect(
      workspace.pages
        .list()
        .map((p) => p.id)
        .sort(),
    ).toEqual([parent!.id, mine.id].sort());
  });

  it('deletes sample pages the user had put in the trash', () => {
    const added = sample.add('2026-12-10', DAY);
    workspace.pages.delete(added.startPageId);
    sample.remove();
    expect(workspace.pages.trash.list()).toEqual([]);
  });

  it('takes the project away again when filling it fails', () => {
    const spy = vi
      .spyOn(workspace.tasks.sprints, 'create')
      .mockImplementation(() => {
        throw new Error('disk full');
      });
    expect(() => sample.add('2026-12-10', DAY)).toThrow('disk full');
    spy.mockRestore();
    expect(everything()).toEqual({
      projects: [],
      pages: [],
      trash: [],
      tasks: [],
      sprints: [],
      labels: [],
    });
    expect(sample.get()).toBeNull();
  });
  it("keeps the user's pages that went to the trash inside a sample page", () => {
    sample.add('2026-12-10', DAY);
    const design = workspace.pages
      .list()
      .find((p) => p.title === 'Game design doc');
    const mine = workspace.pages.create(design!.id, 'My idea');
    workspace.pages.delete(design!.id);
    sample.remove();
    expect(workspace.pages.trash.list().map((p) => p.id)).toEqual([mine.id]);
    const [restored] = workspace.pages.trash.untrash(mine.id);
    expect(restored).toMatchObject({ title: 'My idea', parentId: null });
  });

  it("leaves that day alone when the user's note for it is in the trash", () => {
    const daily = workspace.pages.create(null, 'Mine');
    database.db.$client
      .prepare('INSERT INTO daily_notes (date, page_id) VALUES (?, ?)')
      .run(DAY.date, daily.id);
    workspace.pages.delete(daily.id);
    sample.add('2026-12-10', DAY);
    sample.remove();
    expect(dailyNotes()).toEqual([{ date: DAY.date, pageId: daily.id }]);
  });

  it('marks its daily note as sample content', () => {
    sample.add('2026-12-10', DAY);
    const [note] = dailyNotes();
    expect(markdownOf(note!.pageId)).toMatch(/^\*A sample daily note/);
  });
});

function dailyNotes() {
  return database.db.$client
    .prepare('SELECT date, page_id AS pageId FROM daily_notes')
    .all() as { date: string; pageId: string }[];
}
