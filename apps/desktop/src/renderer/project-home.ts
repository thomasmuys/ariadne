import {
  isArchived,
  localDay,
  type Page,
  type Project,
  type Task,
} from '@ariadne/contracts';
import { projectLabel } from './archived-projects.ts';
import type { AriadneBridge } from '../ipc.ts';
import { buildTree, type TreeNode } from './page-tree/tree.ts';
import {
  createFileBrowser,
  type FileBrowserOptions,
} from './project-files/file-browser.ts';
import {
  createActivityFeed,
  type ActivityFeed,
} from './project-progress/activity-feed.ts';
import { projectProgress } from './project-progress/progress.ts';
import { progressSection } from './project-progress/progress-section.ts';
import { createRunLinks, type RunLinks } from './runs/run-links.ts';
import { createViewHead } from './view-head.ts';
import { createWorkspaceStrip } from './project-workspace/workspace-strip.ts';
import type { InstructionsUi } from './project-instructions/instructions-ui.ts';
import type { MemoryUi } from './project-memory/memory-ui.ts';
import type { SharedFilesUi } from './project-shared-files/shared-ui.ts';
import type { SharedList } from './project-shared-files/shared-list.ts';
import { duePill, statusIcon } from './task-marks/task-marks.ts';
import { STATUS_LABELS } from './tasks/task-moves.ts';
import {
  hasIdentities,
  identityOf,
  onIdentities,
} from './identities/identity-setup.ts';
import { button, el } from './dom.ts';

/** Agent runs on the home: the latest few, and ways to start more. */
export interface ProjectHomeRuns {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens the new run form for the project, with `prompt` filled in. */
  start(projectId: string, prompt?: string): void;
  /** Opens a run. */
  open(id: string): void;
  /** Opens the runs view on the project's runs. */
  showAll(): void;
}

/** Improve Ariadne, offered on the built-in Ariadne project's home. */
export interface ProjectHomeImprove {
  isAriadne(projectId: string): boolean;
  open(): void;
}

/** How many runs the home lists. */
export const HOME_RUNS = 5;

export interface ProjectHomeOptions {
  root: HTMLElement;
  /** The project whose home this is, or undefined when none is chosen. */
  project: () => Project | undefined;
  /** Every page and task as last loaded; the home picks the project's own. */
  pages: () => readonly Page[];
  tasks: () => readonly Task[];
  /** False until tasks have loaded once, so the list doesn't claim none. */
  tasksReady: () => boolean;
  openPage: (id: string) => void;
  openTask: (id: string) => void;
  /** Reads the linked folders and opens their files, for the Files section. */
  files: FileBrowserOptions['api'];
  /**
   * Opens the project's settings, on its name (the default) or its
   * identity field.
   */
  editProjects: (field?: 'name' | 'folders' | 'identity' | 'shared') => void;
  /** Restores an archived project, with Undo. */
  restoreProject: (project: Project) => void;
  /** Each project's instructions, and a way to open their page. */
  instructions: Pick<InstructionsUi, 'follower' | 'repositories' | 'open'>;
  /** Each project's memory, and a way to open its page. */
  memory: Pick<MemoryUi, 'follower' | 'open' | 'tidy'>;
  /** Each project's shared folder, and ways to make and choose it. */
  shared: Pick<SharedFilesUi, 'follower' | 'make' | 'choose'>;
  /** The Shared files section: the folder's files, to handle. */
  sharedList: SharedList;
  /** Lists the project's runs and starts new ones. Left out, no runs show. */
  runs?: ProjectHomeRuns;
  /** Left out, the home offers no Improve Ariadne. */
  improve?: ProjectHomeImprove;
  /** Reads the project's activity; left out, the home has no Activity. */
  activity?: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  onError: (error: unknown) => void;
}

export interface ProjectHome {
  show(): void;
  hide(): void;
  readonly visible: boolean;
  /** Redraws with the current data, once no button is being pressed. */
  render(): void;
  /** After a reconnect: loads the runs and the activity again, if they show. */
  catchUp(): Promise<void>;
  /** Moves the keyboard to the Activity section, if the home has one. */
  focusActivity(): void;
}

/** Open tasks first by how far along they are, then in board order. */
const STATUS_RANK: Record<Task['status'], number> = {
  doing: 0,
  todo: 1,
  done: 2,
};

/** The project's open tasks: in progress first, each in board order. */
export function openTasksOf(tasks: readonly Task[], projectId: string): Task[] {
  return tasks
    .filter((task) => task.projectId === projectId && task.status !== 'done')
    .sort(
      (a, b) =>
        STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
        a.position - b.position,
    );
}

/**
 * A project's home: its pages as a tree, its open tasks, its runs and the
 * files in its linked folders, each opening on click. Pages and tasks come
 * from data the window has already loaded; the Files section reads the
 * folders itself and keeps its own rows, outside the home's redraws.
 */
export function createProjectHome({
  root,
  project,
  pages,
  tasks,
  tasksReady,
  openPage,
  openTask,
  files,
  editProjects,
  restoreProject,
  instructions,
  memory,
  shared,
  sharedList,
  runs,
  improve,
  activity,
  onError,
}: ProjectHomeOptions): ProjectHome {
  const feed: ActivityFeed | undefined = activity
    ? createActivityFeed({
        api: activity,
        openPage,
        openTask,
        ...(runs ? { openRun: (id: string) => runs.open(id) } : {}),
      })
    : undefined;
  const runLinks: RunLinks | undefined = runs
    ? createRunLinks({
        api: runs.api,
        openRun: (id) => runs.open(id),
        label: 'Latest runs',
        empty: 'No runs yet.',
        limit: HOME_RUNS,
      })
    : undefined;
  /** A redraw waits while a button is down, so the click lands. */
  let pressing = false;
  let renderLater = false;
  root.addEventListener('pointerdown', () => (pressing = true));
  const release = () => {
    if (!pressing) return;
    pressing = false;
    // After the click that may follow has run.
    setTimeout(() => {
      if (renderLater) render();
    });
  };
  // A cancelled press (a touch scroll) must not hold redraws forever.
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);

  /** A button that keeps focus when the home redraws. */
  function homeButton(
    text: string,
    focusKey: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const b = button(text, onClick);
    b.dataset.focusKey = focusKey;
    return b;
  }

  function section(title: string, count: number | undefined): HTMLElement {
    const s = el('section', { className: 'home-section' });
    const h = el('h2', { textContent: title });
    if (count !== undefined) {
      const c = el('span', {
        className: 'home-count',
        textContent: String(count),
      });
      h.append(' ', c);
    }
    s.append(h);
    return s;
  }

  function hint(text: string): HTMLElement {
    const p = el('p', { className: 'hint', textContent: text });
    return p;
  }

  function pageList(nodes: readonly TreeNode[], label?: string): HTMLElement {
    const ul = el('ul', { className: 'home-pages' });
    if (label) ul.setAttribute('aria-label', label);
    for (const node of nodes) {
      const li = el('li');
      const open = homeButton(
        node.page.title || 'Untitled',
        `page:${node.page.id}`,
        () => openPage(node.page.id),
      );
      open.className = 'home-item';
      li.append(open);
      if (node.children.length > 0) li.append(pageList(node.children));
      ul.append(li);
    }
    return ul;
  }

  function pagesSection(id: string): HTMLElement {
    const own = pages().filter((page) => page.projectId === id);
    const s = section('Pages', own.length);
    if (own.length === 0) {
      s.append(hint('No pages yet. Choose “New page” to start one here.'));
    } else {
      s.append(pageList(buildTree(own), 'Pages'));
    }
    return s;
  }

  function tasksSection(id: string): HTMLElement {
    if (!tasksReady()) {
      const s = section('Open tasks', undefined);
      s.append(hint('Loading…'));
      return s;
    }
    const open = openTasksOf(tasks(), id);
    const s = section('Open tasks', open.length);
    if (open.length === 0) {
      s.append(hint('No open tasks.'));
      return s;
    }
    const ul = el('ul', { className: 'home-tasks' });
    ul.setAttribute('aria-label', 'Open tasks');
    for (const task of open) {
      const li = el('li');
      const b = homeButton('', `task:${task.id}`, () => openTask(task.id));
      b.className = 'home-item';
      const key = el('span');
      key.className = 'task-key';
      key.textContent = task.key;
      const title = el('span');
      title.className = 'home-task-title';
      title.textContent = task.title || 'Untitled task';
      const status = el('span', {
        className: 'home-task-status',
        textContent: STATUS_LABELS[task.status],
      });
      b.append(statusIcon(task.status), key, title, status);
      if (task.dueDate) b.append(duePill(task.dueDate, localDay(), 'home-due'));
      li.append(b);
      ul.append(li);
    }
    s.append(ul);
    return s;
  }

  function runsSection(p: Project): HTMLElement {
    const s = section('Agent runs', undefined);
    if (!runs || !runLinks) return s;
    const start = homeButton('Start run…', 'start-run', () => runs.start(p.id));
    start.className = 'home-run-start';
    const all = homeButton('All runs', 'all-runs', () => runs.showAll());
    all.className = 'home-runs-all';
    if (isArchived(p)) {
      // The host refuses runs in an archived project: say so first.
      start.disabled = true;
      s.append(hint('Restore this project to start a run in it.'));
    } else if (p.folders.length === 0) {
      // Agents work in a linked folder: say so instead of failing.
      start.disabled = true;
      s.append(hint('Link a folder to start a run in it.'));
    }
    const actions = el('div');
    actions.className = 'home-runs-actions';
    if (improve?.isAriadne(p.id)) {
      const b = homeButton('Improve Ariadne…', 'improve', () => improve.open());
      b.className = 'home-improve primary';
      actions.append(b);
    }
    actions.append(start, all);
    s.append(runLinks.element, actions);
    return s;
  }

  const edit = homeButton('Edit project', 'edit', () => editProjects());
  edit.className = 'quiet small';
  // Who the project works as, with a link to its setting; shown once the
  // user has more than one identity.
  const identity = homeButton('', 'identity', () => editProjects('identity'));
  identity.className = 'quiet small identity-chip';
  const head = createViewHead(identity, edit);
  const heading = head.title;
  const body = el('div');
  body.className = 'home-body';
  const fileBrowser = createFileBrowser({
    api: files,
    pages: () => {
      const id = project()?.id;
      return pages().filter((page) => page.projectId === id);
    },
    openPage,
    editProjects: () => editProjects('folders'),
    ...(runs
      ? { askAgent: (id: string, prompt: string) => runs.start(id, prompt) }
      : {}),
    onError,
  });
  const workspace = createWorkspaceStrip({
    api: files,
    instructions: instructions.follower,
    memory: memory.follower,
    shared: shared.follower,
    repositories: instructions.repositories,
    editFolders: () => editProjects('folders'),
    restore: restoreProject,
    openInstructions: (p) => {
      // The tile is gone once the page opens: Ctrl+K's way in, the same.
      instructions.open(p.id).catch(onError);
    },
    openMemory: (p) => {
      memory.open(p.id).catch(onError);
    },
    tidyMemory: (p) => {
      memory.tidy(p.id).catch(onError);
    },
    openShared: (p) => {
      // With none yet, the tile makes one first, as it says.
      const made =
        shared.follower.get(p.id)?.state === 'none'
          ? shared.make(p.id)
          : Promise.resolve();
      made.then(() => sharedList.open(), onError);
    },
    remakeShared: (p) => {
      shared.make(p.id).catch(onError);
    },
    editShared: () => editProjects('shared'),
    chooseShared: (p) => {
      shared.choose(p.id).catch(onError);
    },
    onError,
  });
  root.replaceChildren(
    head.element,
    workspace.element,
    body,
    sharedList.element,
    fileBrowser.element,
  );
  onIdentities(() => render());

  function render(): void {
    if (root.hidden) return;
    if (pressing) {
      renderLater = true;
      return;
    }
    renderLater = false;
    const p = project();
    if (!p) {
      heading.textContent = 'Project';
      body.replaceChildren(hint('Choose a project to see its home.'));
      workspace.element.hidden = true;
      sharedList.element.hidden = true;
      fileBrowser.element.hidden = true;
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const focus = body.contains(active) ? active?.dataset.focusKey : undefined;
    heading.textContent = projectLabel(p);
    const who = identityOf(p);
    identity.hidden = !who || !hasIdentities();
    identity.textContent = who ? `Works as ${who.name}` : '';
    identity.title = 'Change it in the project’s settings';
    const today = localDay();
    body.replaceChildren(
      progressSection({
        progress: tasksReady()
          ? projectProgress(tasks(), p.id, today)
          : undefined,
        today,
        openTask,
      }),
      ...(feed ? [feed.element] : []),
      pagesSection(p.id),
      tasksSection(p.id),
      ...(runs ? [runsSection(p)] : []),
    );
    workspace.element.hidden = false;
    workspace.update(p);
    sharedList.element.hidden = false;
    fileBrowser.element.hidden = false;
    fileBrowser.update(p);
    // A failed load shows nothing new; a reconnect loads again.
    void runLinks?.show({ projectId: p.id }).catch(() => {});
    feed?.show(p.id);
    if (focus) {
      const again = body.querySelector<HTMLElement>(
        `[data-focus-key="${CSS.escape(focus)}"]`,
      );
      // Keep keyboard users in the same section if the item went away.
      (again ?? heading).focus();
    }
  }

  return {
    show() {
      root.hidden = false;
      // Before the redraw, which then finds the folders already read.
      const p = project();
      if (p) {
        workspace.show(p);
        sharedList.show(p);
        fileBrowser.show(p);
      }
      render();
      heading.focus();
    },
    hide() {
      root.hidden = true;
      workspace.hide();
      sharedList.hide();
      fileBrowser.hide();
      pressing = false;
      renderLater = false;
      void runLinks?.show(undefined);
      feed?.show(undefined);
    },
    get visible() {
      return !root.hidden;
    },
    render,
    async catchUp() {
      if (root.hidden) return;
      await Promise.all([
        workspace.refresh(),
        sharedList.refresh(),
        runLinks?.refresh(),
        feed?.refresh(),
      ]);
    },
    focusActivity() {
      feed?.heading.focus();
    },
  };
}
