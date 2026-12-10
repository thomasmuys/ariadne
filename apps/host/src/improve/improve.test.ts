import type { AgentRun } from '@ariadne/contracts';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import type { StartRun } from '../runs/runs.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import { TaskStore } from '../tasks/store.ts';
import { ImproveAriadne } from './improve.ts';

let dir: string;
let source: string;
let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let projects: ProjectStore;
let started: StartRun[];
let refuse: Error | undefined;
let improve: ImproveAriadne;

const run = (params: StartRun): AgentRun =>
  ({
    id: '00000000-0000-4000-8000-000000000001',
    projectId: params.projectId,
    taskId: params.taskId ?? null,
    folder: params.folder ?? '',
    title: 'run',
    harness: params.harness ?? 'claude',
    model: null,
    permissionMode: params.permissionMode,
    status: 'queued',
    error: null,
    sessionId: null,
    branch: 'ariadne/run',
    review: null,
    pullRequestUrl: null,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    endedAt: null,
  }) as unknown as AgentRun;

async function clone(name: string, packageName = 'ariadne'): Promise<string> {
  const folder = join(dir, name);
  await mkdir(join(folder, 'docs'), { recursive: true });
  await writeFile(
    join(folder, 'package.json'),
    JSON.stringify({ name: packageName }),
  );
  await writeFile(
    join(folder, 'AGENTS.md'),
    '# Working on Ariadne\n\nRead the docs.\n',
  );
  await writeFile(
    join(folder, 'docs/vision.md'),
    '# Vision\n\nA calm workspace.\n',
  );
  return folder;
}

const markdown = (id: string) =>
  storedMarkdown(pages.load(id), { pages, tasks });
const titled = (title: string) => pages.list().find((p) => p.title === title);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ariadne-improve-'));
  source = await clone('ariadne');
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  started = [];
  refuse = undefined;
  improve = new ImproveAriadne({
    db: database.db,
    projects,
    pages,
    tasks,
    runs: {
      start: (params) => {
        started.push(params);
        return refuse ? Promise.reject(refuse) : Promise.resolve(run(params));
      },
    },
  });
});
afterEach(async () => {
  database.close();
  await rm(dir, { recursive: true, force: true });
});

describe('ImproveAriadne', () => {
  it('has no project until a source folder is chosen', () => {
    expect(improve.status()).toEqual({ projectId: null, folder: null });
  });

  it('refuses a folder that is not Ariadne’s source', async () => {
    const other = await clone('other', 'something-else');
    await expect(improve.setFolder(other)).rejects.toThrow(
      /does not hold Ariadne’s source/,
    );
    await expect(improve.setFolder(join(dir, 'gone'))).rejects.toThrow(
      /is not there/,
    );
    expect(projects.list()).toEqual([]);
  });

  it('makes the Ariadne project with its docs as pages', async () => {
    const status = await improve.setFolder(source);
    expect(status.folder).toBe(source);
    const project = projects.get(status.projectId!);
    expect(project).toMatchObject({ name: 'Ariadne', icon: '🧵' });
    expect(project.folders.map((f) => f.path)).toEqual([source]);

    const docs = titled('Docs')!;
    expect(docs.projectId).toBe(project.id);
    const vision = titled('Vision')!;
    expect(vision.parentId).toBe(docs.id);
    expect(markdown(vision.id)).toContain('A calm workspace.');
    expect(titled('Working on Ariadne')?.parentId).toBe(docs.id);
    // Docs missing from the clone are left out.
    expect(titled('Glossary')).toBeUndefined();
  });

  it('keeps one project and follows the docs when the folder changes', async () => {
    const first = await improve.setFolder(source);
    const vision = titled('Vision')!;
    const moved = await clone('moved');
    await writeFile(
      join(moved, 'docs/vision.md'),
      '# Vision\n\nA new vision.\n',
    );

    const second = await improve.setFolder(moved);
    expect(second).toEqual({ projectId: first.projectId, folder: moved });
    expect(projects.list()).toHaveLength(1);
    expect(projects.get(first.projectId!).folders.map((f) => f.path)).toEqual([
      moved,
    ]);
    // The same page, with the file's new content.
    expect(titled('Vision')?.id).toBe(vision.id);
    expect(markdown(vision.id)).toContain('A new vision.');
    expect(pages.list().filter((p) => p.title === 'Vision')).toHaveLength(1);
  });

  it('brings a deleted doc page back on the next look', async () => {
    await improve.setFolder(source);
    pages.delete(titled('Vision')!.id);
    await improve.setFolder(source);
    expect(markdown(titled('Vision')!.id)).toContain('A calm workspace.');
  });

  it('forgets the project once it is deleted, or the folder unlinked', async () => {
    const { projectId } = await improve.setFolder(source);
    projects.removeFolder(projectId!, source);
    expect(improve.status()).toEqual({ projectId, folder: null });
    projects.delete(projectId!);
    expect(improve.status()).toEqual({ projectId: null, folder: null });
  });

  it('files an idea as a task and queues a run on it', async () => {
    const { projectId } = await improve.setFolder(source);
    const { task } = await improve.start(
      'Show word counts on pages\n\nIn the page header.',
      'codex',
    );
    expect(task).toMatchObject({
      title: 'Show word counts on pages',
      status: 'doing',
      projectId,
    });
    expect(storedMarkdown(tasks.load(task.id), { pages, tasks })).toContain(
      'In the page header.',
    );
    expect(started).toHaveLength(1);
    const params = started[0]!;
    expect(params).toMatchObject({
      projectId,
      folder: source,
      taskId: task.id,
      harness: 'codex',
      permissionMode: 'acceptEdits',
      queue: true,
    });
    expect(params.prompt.split('\n')[0]).toBe('Show word counts on pages');
    expect(params.prompt).toContain(`task ${task.key}`);
    expect(params.prompt).toContain('AGENTS.md');
    expect(params.prompt).toContain('## Try it');
  });

  it('takes the task back out when the run cannot start', async () => {
    await improve.setFolder(source);
    refuse = new Error('That folder is not a Git repository');
    await expect(improve.start('Faster search', 'claude')).rejects.toThrow(
      'not a Git repository',
    );
    expect(tasks.list()).toEqual([]);
  });

  it('asks for the source folder before starting', async () => {
    await expect(improve.start('Faster search', 'claude')).rejects.toThrow(
      /source first/,
    );
    expect(tasks.list()).toEqual([]);
  });
});
