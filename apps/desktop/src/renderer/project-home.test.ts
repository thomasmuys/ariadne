// @vitest-environment happy-dom
import type { AgentRun, Page, Project, Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { fakeMemory } from './project-memory/fake-memory.ts';
import {
  fakeShared,
  fakeSharedList,
} from './project-shared-files/fake-shared.ts';
import { fakeInstructions } from './project-instructions/fake-instructions.ts';
import {
  createProjectHome,
  HOME_RUNS,
  openTasksOf,
  type ProjectHomeImprove,
  type ProjectHomeOptions,
  type ProjectHomeRuns,
} from './project-home.ts';

const P1 = '00000000-0000-4000-a000-000000000001';
const P2 = '00000000-0000-4000-a000-000000000002';
const NOW = '2026-12-09T00:00:00.000Z';

const project = (
  id: string,
  name: string,
  folders: string[] = [],
): Project => ({
  id,
  name,
  icon: '',
  color: null,
  pinned: false,
  position: 0,
  folders: folders.map((path) => ({ path, missing: path.includes('gone') })),
  ai: null,
  identityId: null,
  cloudRuns: false,
  codexCloudRuns: false,
  archivedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
});

let n = 100;
const uuid = () =>
  `00000000-0000-4000-a000-${String((n += 1)).padStart(12, '0')}`;

const page = (
  title: string,
  projectId: string | null,
  parentId: string | null = null,
  position = 0,
): Page => ({
  id: uuid(),
  parentId,
  title,
  position,
  isTemplate: false,
  isDatabase: false,
  icon: '',
  projectId,
  updatedAt: NOW,
});

const task = (
  title: string,
  projectId: string | null,
  status: Task['status'],
  position = 0,
): Task => ({
  id: uuid(),
  key: `T-${n}`,
  title,
  status,
  position,
  priority: 'none',
  dueDate: null,
  labels: [],
  kind: 'task',
  parentId: null,
  doneAt: status === 'done' ? NOW : null,
  projectId,
  sprintId: null,
  fieldValues: {},
  blockedBy: [],
  repeat: null,
  remindAt: null,
  fromRun: null,
  today: null,
  createdAt: NOW,
  updatedAt: NOW,
});

function setup(runs?: ProjectHomeRuns, improve?: ProjectHomeImprove) {
  document.body.innerHTML = '<section id="project-home" hidden></section>';
  const root = document.querySelector<HTMLElement>('#project-home')!;
  const top = page('Design', P1, null, 0);
  const state = {
    project: project(P1, 'Game', ['/work/game', '/mnt/gone']) as
      Project | undefined,
    pages: [
      page('Story', P1, null, 1),
      top,
      page('Levels', P1, top.id),
      page('Other', P2),
      page('Loose', null),
    ],
    tasks: [
      task('Write intro', P1, 'todo', 0),
      task('Shipped', P1, 'done'),
      task('Build level', P1, 'doing'),
      task('Elsewhere', P2, 'todo'),
    ],
    tasksReady: true,
  };
  const openPage = vi.fn();
  const openTask = vi.fn();
  const openFolder = vi.fn<(path: string) => Promise<void>>(
    async () => undefined,
  );
  const files = {
    call: vi.fn(async () => ({ entries: [], truncated: false })),
    openFolder,
    openProjectFile: vi.fn(async () => undefined),
  } as unknown as ProjectHomeOptions['files'];
  const editProjects = vi.fn();
  const errors: unknown[] = [];
  const home = createProjectHome({
    root,
    project: () => state.project,
    pages: () => state.pages,
    tasks: () => state.tasks,
    tasksReady: () => state.tasksReady,
    openPage,
    openTask,
    files,
    editProjects,
    restoreProject: vi.fn(),
    instructions: fakeInstructions(),
    memory: fakeMemory(),
    shared: fakeShared(),
    sharedList: fakeSharedList(),
    ...(runs ? { runs } : {}),
    ...(improve ? { improve } : {}),
    onError: (error) => errors.push(error),
  });
  const texts = (selector: string) =>
    [...root.querySelectorAll(selector)].map((e) => e.textContent);
  return {
    root,
    state,
    home,
    openPage,
    openTask,
    openFolder,
    editProjects,
    errors,
    texts,
  };
}

describe('openTasksOf', () => {
  it('lists open tasks of one project, in progress first', () => {
    const { state } = setup();
    expect(openTasksOf(state.tasks, P1).map((t) => t.title)).toEqual([
      'Build level',
      'Write intro',
    ]);
  });
});

describe('project home', () => {
  it('shows the project’s pages as a tree, its open tasks and folders', () => {
    const { home, root, texts } = setup();
    home.show();
    expect(root.querySelector('h1')?.textContent).toBe('Game');
    expect(document.activeElement).toBe(root.querySelector('h1'));
    expect(texts('.home-section > .home-pages > li > button')).toEqual([
      'Design',
      'Story',
    ]);
    expect(texts('.home-pages .home-pages button')).toEqual(['Levels']);
    expect(texts('.home-task-title')).toEqual(['Build level', 'Write intro']);
    expect(texts('.file-roots > li .file-folder')).toEqual([
      '/work/game',
      '/mnt/gone',
    ]);
    expect(texts('.file-roots .badge')).toEqual(['Not found']);
    expect(texts('h2')).toEqual([
      'Workspace',
      'Progress',
      'Pages 3',
      'Open tasks 2',
      'Files',
    ]);
    expect(texts('.home-progress-summary')).toEqual([
      '1 of 3 tasks done · 2 open',
    ]);
  });

  it('opens each item on click', async () => {
    const { home, root, state, openPage, openTask, openFolder, editProjects } =
      setup();
    home.show();
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')];
    buttons.find((b) => b.textContent === 'Levels')!.click();
    expect(openPage).toHaveBeenCalledWith(state.pages[2]!.id);
    root.querySelector<HTMLButtonElement>('.home-tasks button')!.click();
    expect(openTask).toHaveBeenCalledWith(state.tasks[2]!.id);
    root
      .querySelector<HTMLButtonElement>('[aria-label^="Show /work/game"]')!
      .click();
    expect(openFolder).toHaveBeenCalledWith('/work/game');
    root.querySelector<HTMLButtonElement>('.link-folder')!.click();
    // Settings › Projects, with the keyboard on Link folder….
    expect(editProjects).toHaveBeenCalledWith('folders');
  });

  it('reports a folder that cannot be opened', async () => {
    const { home, root, openFolder, errors } = setup();
    openFolder.mockRejectedValueOnce(new Error('gone'));
    home.show();
    root
      .querySelector<HTMLButtonElement>('[aria-label^="Show /work/game"]')!
      .click();
    await Promise.resolve();
    await Promise.resolve();
    expect(errors).toHaveLength(1);
  });

  it('says when tasks have not loaded yet, and when there is nothing', () => {
    const { home, state, texts } = setup();
    state.tasksReady = false;
    state.pages = [];
    state.project = project(P1, 'Game');
    home.show();
    expect(texts('.hint')).toEqual([
      'Loading…',
      'No pages yet. Choose “New page” to start one here.',
      'Loading…',
      'No folders linked yet.',
    ]);
    state.tasksReady = true;
    state.tasks = [];
    home.render();
    expect(texts('.hint').slice(0, 3)).toEqual([
      'No tasks yet. Tasks you add to this project show here.',
      'No pages yet. Choose “New page” to start one here.',
      'No open tasks.',
    ]);
  });

  it('keeps focus on the same item across a redraw', () => {
    const { home, root, state } = setup();
    home.show();
    root
      .querySelector<HTMLButtonElement>('.home-tasks li:nth-child(2) button')!
      .focus();
    state.tasks = [...state.tasks, task('New one', P1, 'doing', 1)];
    home.render();
    expect(document.activeElement?.textContent).toContain('Write intro');
    // An item that went away leaves focus on the heading, not the body.
    state.tasks = state.tasks.filter((t) => t.title !== 'Write intro');
    home.render();
    expect(document.activeElement).toBe(root.querySelector('h1'));
  });

  it('holds a redraw while a button is pressed', async () => {
    const { home, root, state, texts } = setup();
    home.show();
    root
      .querySelector('.home-tasks button')!
      .dispatchEvent(new Event('pointerdown', { bubbles: true }));
    state.tasks = [];
    home.render();
    expect(texts('.home-task-title')).toHaveLength(2);
    document.dispatchEvent(new Event('pointerup'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(texts('.home-task-title')).toHaveLength(0);
  });

  it('draws nothing while hidden', () => {
    const { home, root } = setup();
    home.render();
    expect(root.querySelector('.home-body .home-section')).toBeNull();
    expect(root.querySelector('.file-roots li')).toBeNull();
    home.show();
    home.hide();
    expect(home.visible).toBe(false);
  });
});

describe('Claude Code runs on the project home', () => {
  const run = (i: number): AgentRun => ({
    id: `00000000-0000-4000-a000-${String(900 + i).padStart(12, '0')}`,
    projectId: P1,
    taskId: null,
    folder: '/work/game',
    title: `Run ${i}`,
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'acceptEdits',
    where: 'computer',
    cloudUrl: null,
    status: 'done',
    sessionId: null,
    error: null,
    costUsd: null,
    pending: [],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: new Date(Date.UTC(2026, 11, 9, 10, i)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 11, 9, 10, i)).toISOString(),
    endedAt: null,
  });

  function withRuns(list: AgentRun[], improve?: ProjectHomeImprove) {
    const calls: unknown[] = [];
    const runs = {
      api: {
        call: vi.fn(async (_method: string, params: unknown) => {
          calls.push(params);
          return list;
        }),
        onHostEvent: () => () => {},
      } as never,
      start: vi.fn(),
      open: vi.fn(),
      showAll: vi.fn(),
    };
    return { runs, calls, ...setup(runs, improve) };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('lists the latest runs and starts, opens and shows all', async () => {
    const list = Array.from({ length: HOME_RUNS + 2 }, (_, i) => run(i));
    const t = withRuns(list);
    t.home.show();
    await settle();
    expect(t.calls).toEqual([{ projectId: P1 }]);
    const titles = t.texts('.run-link-title');
    expect(titles).toHaveLength(HOME_RUNS);
    expect(titles[0]).toBe(`Run ${HOME_RUNS + 1}`);
    t.root.querySelector<HTMLElement>('.run-link')!.click();
    expect(t.runs.open).toHaveBeenCalledWith(list.at(-1)!.id);
    t.root.querySelector<HTMLButtonElement>('.home-run-start')!.click();
    expect(t.runs.start).toHaveBeenCalledWith(P1);
    t.root.querySelector<HTMLButtonElement>('.home-runs-all')!.click();
    expect(t.runs.showAll).toHaveBeenCalled();
    // A redraw keeps the list without asking the host again.
    t.home.render();
    expect(t.texts('.run-link-title')).toHaveLength(HOME_RUNS);
    expect(t.calls).toHaveLength(1);
  });

  it('offers Improve Ariadne on the Ariadne project only', () => {
    const open = vi.fn();
    let ariadne = P2;
    const t = withRuns([], { isAriadne: (id) => id === ariadne, open });
    t.home.show();
    expect(t.root.querySelector('.home-improve')).toBeNull();
    ariadne = P1;
    t.home.render();
    t.root.querySelector<HTMLButtonElement>('.home-improve')!.click();
    expect(open).toHaveBeenCalled();
  });

  it('cannot start a run without a linked folder', () => {
    const t = withRuns([]);
    t.state.project = project(P1, 'Game');
    t.home.show();
    expect(
      t.root.querySelector<HTMLButtonElement>('.home-run-start')!.disabled,
    ).toBe(true);
  });
});

describe('project home activity', () => {
  it('shows the project’s activity, stops when hidden, and takes the keyboard to it', async () => {
    document.body.innerHTML = '<section id="project-home" hidden></section>';
    const root = document.querySelector<HTMLElement>('#project-home')!;
    const call = vi.fn(async (method: string) =>
      method === 'projects.activity'
        ? { entries: [], more: false }
        : { entries: [], truncated: false },
    );
    const api = { call, onHostEvent: () => () => {} };
    const home = createProjectHome({
      root,
      project: () => project(P1, 'Game'),
      pages: () => [],
      tasks: () => [],
      tasksReady: () => true,
      openPage: vi.fn(),
      openTask: vi.fn(),
      files: api as unknown as ProjectHomeOptions['files'],
      editProjects: vi.fn(),
      restoreProject: vi.fn(),
      instructions: fakeInstructions(),
      memory: fakeMemory(),
      shared: fakeShared(),
      sharedList: fakeSharedList(),
      activity: api as unknown as NonNullable<ProjectHomeOptions['activity']>,
      onError: vi.fn(),
    });
    home.show();
    await vi.waitFor(() =>
      expect(root.querySelector('.home-activity .hint')?.textContent).toBe(
        'Nothing happened in the last 7 days.',
      ),
    );
    expect(call).toHaveBeenCalledWith(
      'projects.activity',
      expect.objectContaining({ projectId: P1 }),
    );
    home.focusActivity();
    expect(document.activeElement?.textContent).toBe('Activity');
    home.hide();
    home.show();
    const asked = call.mock.calls.filter(([m]) => m === 'projects.activity');
    expect(asked).toHaveLength(2);
  });
});
