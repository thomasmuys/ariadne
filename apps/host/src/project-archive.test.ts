import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { PageStore } from './pages.ts';
import { ProjectError, ProjectStore } from './projects.ts';
import { meaningFilter } from './search-rpc.ts';
import { TaskSearch } from './tasks/search.ts';
import { TaskStore } from './tasks/store.ts';

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let projects: ProjectStore;
let folder: string;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  folder = mkdtempSync(join(tmpdir(), 'ariadne-archive-'));
});
afterEach(() => {
  database.close();
  rmSync(folder, { recursive: true, force: true });
});

const names = () => projects.list().map((p) => p.name);

describe('archiving a project', () => {
  it('keeps its pages, tasks and place, and restores it where it was', () => {
    const a = projects.create('A');
    const b = projects.create('B');
    projects.create('C');
    pages.create(null, 'Plan', undefined, b.id);
    tasks.add('Ship it', { projectId: b.id });
    const heard: unknown[] = [];
    projects.onChange(({ origin }) => heard.push(origin));

    const archived = projects.update(b.id, { archived: true }, 'me');
    expect(archived.archivedAt).not.toBeNull();
    expect(heard).toEqual(['me']);
    // Archiving again changes nothing and tells no one.
    projects.update(b.id, { archived: true });
    expect(heard).toEqual(['me']);
    expect(pages.list().filter((p) => p.projectId === b.id)).toHaveLength(1);
    expect(tasks.list().filter((t) => t.projectId === b.id)).toHaveLength(1);

    // Moving the others counts only projects in use.
    projects.move(a.id, 1);
    expect(names()).toEqual(['C', 'B', 'A']);

    const restored = projects.update(b.id, { archived: false });
    expect(restored.archivedAt).toBeNull();
    expect(restored.position).toBe(1);
  });

  it('refuses to move an archived project', () => {
    const a = projects.create('A');
    projects.create('B');
    projects.update(a.id, { archived: true });
    expect(() => projects.move(a.id, 1)).toThrow(ProjectError);
  });
});

describe('search without a project', () => {
  it('leaves out the pages and tasks of archived projects', () => {
    const game = projects.create('Game');
    const other = projects.create('Other');
    const page = pages.create(null, 'Plan the cave', undefined, game.id);
    pages.create(null, 'Plan the garden', undefined, other.id);
    pages.create(null, 'Plan the week');
    const task = tasks.add('Plan the boss', { projectId: game.id });
    const search = new TaskSearch(database.db);
    const pageTitles = (projectId?: string) =>
      pages
        .search('plan', projectId ? { projectId } : {})
        .map((hit) => hit.title)
        .sort();
    const taskTitles = (projectId?: string) =>
      search.search('plan', { limit: 10, projectId }).map((hit) => hit.title);

    projects.update(game.id, { archived: true });
    expect(pageTitles()).toEqual(['Plan the garden', 'Plan the week']);
    expect(taskTitles()).toEqual([]);
    // Searching in the archived project itself still finds them.
    expect(pageTitles(game.id)).toEqual(['Plan the cave']);
    expect(taskTitles(game.id)).toEqual(['Plan the boss']);
    const meaning = meaningFilter(database.db, {});
    expect(meaning?.('page', page.id)).toBe(false);
    expect(meaning?.('task', task.id)).toBe(false);

    projects.update(game.id, { archived: false });
    expect(pageTitles()).toHaveLength(3);
    expect(taskTitles()).toEqual(['Plan the boss']);
    expect(meaningFilter(database.db, {})).toBeUndefined();
  });
});
