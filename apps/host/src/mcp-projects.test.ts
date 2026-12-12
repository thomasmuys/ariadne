import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { startMcp, type RunningMcp } from './mcp.ts';
import { AGENT_ORIGIN } from './origins.ts';
import { PageStore } from './pages.ts';
import { SharedFolders } from './project-context/shared-folder.ts';
import { ProjectStore } from './projects.ts';
import type { MeaningFilter, MeaningSearch } from './semantic.ts';
import { TaskStore } from './tasks/store.ts';

const TOKEN = 'a'.repeat(43);
let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let projects: ProjectStore;
let mcp: RunningMcp;
let client: Client | undefined;
let folder: string;
/** The filter the last search by meaning got. */
let lastFilter: MeaningFilter | undefined;
let sharedFolders: SharedFolders;

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  folder = mkdtempSync(join(tmpdir(), 'ariadne-mcp-project-'));
  // Every page and task matches; the filter decides what shows.
  const semantic: MeaningSearch = {
    search: async (_query, limit = 10, keep) => {
      lastFilter = keep;
      return [
        ...pages.list().map((page) => ({
          kind: 'page' as const,
          id: page.id,
          title: page.title,
          snippet: '',
          score: 0.9,
        })),
        ...tasks.list().map((task) => ({
          kind: 'task' as const,
          id: task.id,
          key: task.key,
          title: task.title,
          snippet: '',
          score: 0.9,
        })),
      ]
        .filter((hit) => !keep || keep(hit.kind, hit.id))
        .slice(0, limit);
    },
  };
  sharedFolders = new SharedFolders({
    db: database.db,
    projects,
    documentsFolder: folder,
  });
  mcp = await startMcp({
    pages,
    tasks,
    projects,
    semantic,
    sharedFolders,
    token: TOKEN,
    port: 0,
  });
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    }),
  );
});
afterEach(async () => {
  await client?.close();
  client = undefined;
  await mcp.close();
  await projects.folderChecks();
  database.close();
  rmSync(folder, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client!.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? '', isError: !!result.isError };
}

/** Two games, each with a page and a task, and one of each in no project. */
function twoGames() {
  const orbitFolder = join(folder, 'orbit');
  const orbit = projects.create('Orbit', '🚀', [orbitFolder]);
  const tide = projects.create('Tide', '', [join(folder, 'tide')]);
  const orbitPage = pages.create(null, 'Orbit design', undefined, orbit.id);
  pages.create(orbitPage.id, 'Orbit levels');
  pages.create(null, 'Tide design', undefined, tide.id);
  pages.create(null, 'Shopping list');
  tasks.create('Tune orbit gravity', 'todo', undefined, {
    projectId: orbit.id,
  });
  tasks.create('Draw tide waves', 'todo', undefined, { projectId: tide.id });
  tasks.create('Buy milk');
  return { orbit, tide, orbitFolder };
}

describe('MCP project tools', () => {
  it('creates a project in one change and edits only the fields given', async () => {
    const heard: unknown[] = [];
    projects.onChange(({ origin }) => heard.push(origin));
    const made = await call('create_project', {
      name: ' Garden ',
      icon: '🌱',
      color: 'green',
    });
    const [garden] = projects.list();
    expect(garden).toMatchObject({
      name: 'Garden',
      icon: '🌱',
      color: 'green',
      folders: [],
    });
    expect(made.text).toContain(`🌱 Garden (id: ${garden!.id})`);
    expect(heard).toEqual([AGENT_ORIGIN]);

    const edited = await call('update_project', {
      project: 'garden',
      name: ' Kitchen garden ',
      description: ' Herbs ',
      icon: '🌿',
    });
    expect(edited.text).toContain(`🌿 Kitchen garden (id: ${garden!.id})`);
    expect(projects.get(garden!.id)).toMatchObject({
      description: 'Herbs',
      color: 'green',
    });
    expect((await call('list_projects')).text).toContain('description: Herbs');
    await call('update_project', {
      project: garden!.id,
      description: '',
      icon: '',
      color: null,
    });
    expect(projects.get(garden!.id)).toMatchObject({
      name: 'Kitchen garden',
      description: '',
      icon: '',
      color: null,
    });
    expect(heard).toEqual([AGENT_ORIGIN, AGENT_ORIGIN, AGENT_ORIGIN]);
  });

  it('refuses invalid details, access to disk and changes to permissions', async () => {
    for (const fields of [
      { name: ' ' },
      { name: 'A', folders: [folder] },
      { name: 'A', color: 'lime' },
    ])
      expect((await call('create_project', fields)).isError).toBe(true);
    expect(projects.list()).toEqual([]);
    const project = projects.create('Garden');
    for (const fields of [
      {},
      { name: '' },
      { icon: 'a'.repeat(17) },
      { description: 'a'.repeat(501) },
      { description: 'First\nSecond' },
      { folders: [folder] },
      { name: 'Other', cloudRuns: true },
    ])
      expect(
        (await call('update_project', { project: project.id, ...fields }))
          .isError,
      ).toBe(true);
    projects.create('Garden');
    expect(
      (await call('update_project', { project: 'Garden', name: 'Other' })).text,
    ).toContain('use the id');
    expect(projects.get(project.id)).toEqual(project);
  });

  it('moves among active projects, leaving archived projects in their slots', async () => {
    const a = projects.create('A');
    const b = projects.create('B');
    projects.update(b.id, { archived: true });
    projects.create('C');
    expect(
      (await call('move_project', { project: 'B', index: 0 })).isError,
    ).toBe(true);
    expect(
      (await call('move_project', { project: 'A', index: -1 })).isError,
    ).toBe(true);
    const moved = await call('move_project', { project: a.id, index: 99 });
    expect(moved.text).toContain('index 1');
    expect(projects.list().map((p) => p.name)).toEqual(['C', 'B', 'A']);
  });

  it('lists projects with their folders and counts', async () => {
    expect((await call('list_projects')).text).toBe(
      'There are no projects yet.',
    );
    const { orbit, orbitFolder } = twoGames();
    const listed = (await call('list_projects')).text;
    expect(listed).toContain(`- 🚀 Orbit (id: ${orbit.id})`);
    expect(listed).toContain(`2 pages, 1 open task; folders: ${orbitFolder}`);
    expect(listed).toContain('- Tide (id:');
  });

  it('lists the trash for one project and names it', async () => {
    const { orbit } = twoGames();
    const [design] = pages.list().filter((p) => p.title === 'Orbit design');
    pages.delete(design!.id);
    pages.delete(pages.list().find((p) => p.title === 'Tide design')!.id);
    const all = (await call('list_trash')).text;
    expect(all).toContain('Orbit design');
    expect(all).toContain('Tide design');
    expect(all).toContain('project: 🚀 Orbit');
    expect(all).not.toContain(orbit.id);
    const only = (await call('list_trash', { project: orbit.id })).text;
    expect(only).toContain('Orbit design');
    expect(only).not.toContain('Tide design');
  });

  it('finds the project of a working folder', async () => {
    const { orbit, orbitFolder } = twoGames();
    const found = await call('find_project', {
      folder: join(orbitFolder, 'src', 'game'),
    });
    expect(found.text).toContain(`Orbit (id: ${orbit.id})`);
    expect(
      (await call('find_project', { folder: join(folder, 'elsewhere') })).text,
    ).toContain('No project links a folder that holds');
    expect((await call('find_project', { folder: 'src' })).isError).toBe(true);
  });

  it('names a project’s shared folder and finds the project from it', async () => {
    const book = projects.create('Book', '', []);
    const made = await sharedFolders.make(book.id);
    if (made.state !== 'ready') throw new Error('not made');
    expect((await call('list_projects')).text).toContain(
      `shared folder (the user and every agent in the project read and write it): ${made.path}`,
    );
    const found = await call('find_project', {
      folder: join(made.path, 'interviews'),
    });
    expect(found.text).toContain(`Book (id: ${book.id})`);
  });

  it('asks for the id when a folder is linked to two projects', async () => {
    const { orbit, orbitFolder } = twoGames();
    const twin = projects.create('Orbit remake', '', [orbitFolder]);
    const found = (await call('find_project', { folder: orbitFolder })).text;
    expect(found).toContain('linked to 2 projects');
    expect(found).toContain(orbit.id);
    expect(found).toContain(twin.id);
    const listed = await call('list_tasks', { project: orbitFolder });
    expect(listed.isError).toBe(true);
    expect(listed.text).toContain('pass the id of the one you mean');
  });

  it('says a path that is not full is not a name either', async () => {
    twoGames();
    const result = await call('list_tasks', { project: '~/games/orbit' });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('is not a full path');
  });

  it("lists only that game's tasks from the game's folder", async () => {
    const { orbitFolder } = twoGames();
    const listed = await call('list_tasks', {
      project: join(orbitFolder, 'Assets'),
    });
    expect(listed.isError).toBe(false);
    expect(listed.text).toContain('Tasks in 🚀 Orbit:');
    expect(listed.text).toContain('Tune orbit gravity');
    expect(listed.text).not.toContain('Draw tide waves');
    expect(listed.text).not.toContain('Buy milk');

    const all = (await call('list_tasks')).text;
    expect(all).toContain('Draw tide waves');
    expect(all).toContain('Buy milk');
  });

  it('takes a project by name or id, and says when there is none', async () => {
    const { tide } = twoGames();
    expect((await call('list_tasks', { project: 'tide' })).text).toContain(
      'Draw tide waves',
    );
    expect((await call('list_tasks', { project: tide.id })).text).toContain(
      'Draw tide waves',
    );
    const missing = await call('list_tasks', { project: 'Nope' });
    expect(missing).toEqual({
      text: 'No project called “Nope”. list_projects shows them all.',
      isError: true,
    });
    const outside = await call('list_pages', {
      project: join(folder, 'elsewhere'),
    });
    expect(outside.isError).toBe(true);
    projects.create('Tide', '');
    expect((await call('list_tasks', { project: 'Tide' })).text).toContain(
      'use the id from list_projects',
    );
  });

  it("lists and searches only the project's pages", async () => {
    twoGames();
    const tree = (await call('list_pages', { project: 'Orbit' })).text;
    expect(tree).toContain('Pages in 🚀 Orbit:');
    expect(tree).toContain('- Orbit design');
    expect(tree).toContain('  - Orbit levels');
    expect(tree).not.toContain('Tide design');
    expect(tree).not.toContain('Shopping list');

    const hits = (
      await call('search_pages', { query: 'design', project: 'Tide' })
    ).text;
    expect(hits).toContain('Tide design');
    expect(hits).not.toContain('Orbit design');
    expect((await call('search_pages', { query: 'design' })).text).toContain(
      'Orbit design',
    );
  });

  it('searches tasks and meaning only in the project', async () => {
    twoGames();
    const hits = await call('search_tasks', {
      query: 'orbit',
      project: 'Tide',
    });
    expect(hits.text).toBe('No tasks in Tide match “orbit”.');
    expect(
      (await call('search_tasks', { query: 'T-1', project: 'Tide' })).text,
    ).toBe('No tasks in Tide match “T-1”.');
    expect(
      (await call('search_tasks', { query: 'T-1', project: 'Orbit' })).text,
    ).toContain('Tune orbit gravity');

    const near = (
      await call('search_by_meaning', { query: 'anything', project: 'Orbit' })
    ).text;
    expect(lastFilter).toBeDefined();
    expect(near).toContain('Orbit design');
    expect(near).toContain('Orbit levels');
    expect(near).toContain('Tune orbit gravity');
    expect(near).not.toContain('Tide');
    expect(near).not.toContain('Buy milk');
    await call('search_by_meaning', { query: 'anything' });
    expect(lastFilter).toBeUndefined();
  });

  it('creates pages and tasks in the project', async () => {
    const { orbit, tide, orbitFolder } = twoGames();
    const page = await call('create_page', {
      title: 'Boss ideas',
      project: orbitFolder,
    });
    expect(page.text).toMatch(
      /^Created “Boss ideas” \(id: [\w-]+\), at the top level of 🚀 Orbit\.$/,
    );
    expect(pages.list().find((p) => p.title === 'Boss ideas')?.projectId).toBe(
      orbit.id,
    );

    const task = await call('create_task', {
      title: 'Add boss',
      project: 'Orbit',
    });
    expect(task.text).toContain('“Add boss” in 🚀 Orbit, in To do');
    expect(tasks.list().find((t) => t.title === 'Add boss')?.projectId).toBe(
      orbit.id,
    );

    const orbitPage = pages.list().find((p) => p.title === 'Orbit design')!;
    const child = await call('create_page', {
      title: 'Boss arena',
      parent_id: orbitPage.id,
      project: 'Orbit',
    });
    expect(child.isError).toBe(false);
    expect(pages.list().find((p) => p.title === 'Boss arena')).toMatchObject({
      parentId: orbitPage.id,
      projectId: orbit.id,
    });

    // A parent in another project would put the item there instead.
    const tidePage = pages.list().find((p) => p.title === 'Tide design')!;
    const wrongPage = await call('create_page', {
      title: 'Stray',
      parent_id: tidePage.id,
      project: 'Orbit',
    });
    expect(wrongPage.isError).toBe(true);
    const tideTask = tasks.list().find((t) => t.projectId === tide.id)!;
    const wrongTask = await call('create_task', {
      title: 'Stray',
      parent: tideTask.key,
      project: 'Orbit',
    });
    expect(wrongTask).toEqual({
      text: `${tideTask.key} is not in 🚀 Orbit. Leave out the project, or pick a parent inside it.`,
      isError: true,
    });
    expect(pages.list().some((p) => p.title === 'Stray')).toBe(false);
    expect(tasks.list().some((t) => t.title === 'Stray')).toBe(false);
  });
});

describe('archive_project', () => {
  it('archives and restores a project, and lists it as archived', async () => {
    const { orbit } = twoGames();
    const heard: unknown[] = [];
    projects.onChange(({ origin }) => heard.push(origin));
    const archived = await call('archive_project', { project: 'orbit' });
    expect(archived).toMatchObject({ isError: false });
    expect(archived.text).toMatch(/^Archived 🚀 Orbit/);
    expect(projects.get(orbit.id).archivedAt).not.toBeNull();
    // Every window hears of it: the agent is none of them.
    expect(heard).toContain(AGENT_ORIGIN);
    expect((await call('list_projects')).text).toContain('Orbit (archived)');
    expect((await call('archive_project', { project: 'Orbit' })).text).toMatch(
      /already archived/,
    );
    const restored = await call('archive_project', {
      project: orbit.id,
      archived: false,
    });
    expect(restored.text).toMatch(/^Restored 🚀 Orbit/);
    expect(projects.get(orbit.id).archivedAt).toBeNull();
    expect(await call('archive_project', { project: 'Nope' })).toMatchObject({
      isError: true,
    });
  });
});
