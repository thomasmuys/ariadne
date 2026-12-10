import type { Page, Project, Task } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { buildTree, type TreeNode } from './page-tree.ts';
import { createRunLinks, type RunLinks } from './runs/run-links.ts';

/** Claude Code runs on the home: the latest few, and ways to start more. */
export interface ProjectHomeRuns {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens the new run form for the project. */
  start(projectId: string): void;
  /** Opens a run. */
  open(id: string): void;
  /** Opens the runs view on the project's runs. */
  showAll(): void;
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
  /** Shows a linked folder in the system file manager. */
  openFolder: (path: string) => Promise<void>;
  /** Opens the projects list, to rename the project or link folders. */
  editProjects: () => void;
  /** Lists the project's runs and starts new ones. Left out, no runs show. */
  runs?: ProjectHomeRuns;
  onError: (error: unknown) => void;
}

export interface ProjectHome {
  show(): void;
  hide(): void;
  readonly visible: boolean;
  /** Redraws with the current data, once no button is being pressed. */
  render(): void;
  /** After a reconnect: loads the runs again, if they show. */
  catchUp(): Promise<void>;
}

const STATUS_LABEL: Record<Task['status'], string> = {
  doing: 'In progress',
  todo: 'To do',
  done: 'Done',
};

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
 * A project's home: its pages as a tree, its open tasks and its linked
 * folders, each opening on click. It draws only from data the window has
 * already loaded, so it never waits on the host except to open a folder.
 */
export function createProjectHome({
  root,
  project,
  pages,
  tasks,
  tasksReady,
  openPage,
  openTask,
  openFolder,
  editProjects,
  runs,
  onError,
}: ProjectHomeOptions): ProjectHome {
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

  function button(
    text: string,
    focusKey: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.dataset.focusKey = focusKey;
    b.addEventListener('click', onClick);
    return b;
  }

  function section(title: string, count: number | undefined): HTMLElement {
    const s = document.createElement('section');
    s.className = 'home-section';
    const h = document.createElement('h2');
    h.textContent = title;
    if (count !== undefined) {
      const c = document.createElement('span');
      c.className = 'home-count';
      c.textContent = String(count);
      h.append(' ', c);
    }
    s.append(h);
    return s;
  }

  function hint(text: string): HTMLElement {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = text;
    return p;
  }

  function pageList(nodes: readonly TreeNode[], label?: string): HTMLElement {
    const ul = document.createElement('ul');
    ul.className = 'home-pages';
    if (label) ul.setAttribute('aria-label', label);
    for (const node of nodes) {
      const li = document.createElement('li');
      const open = button(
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
    const ul = document.createElement('ul');
    ul.className = 'home-tasks';
    ul.setAttribute('aria-label', 'Open tasks');
    for (const task of open) {
      const li = document.createElement('li');
      const b = button('', `task:${task.id}`, () => openTask(task.id));
      b.className = 'home-item';
      const key = document.createElement('span');
      key.className = 'task-key';
      key.textContent = task.key;
      const title = document.createElement('span');
      title.className = 'home-task-title';
      title.textContent = task.title || 'Untitled task';
      const status = document.createElement('span');
      status.className = `badge status-${task.status}`;
      status.textContent = STATUS_LABEL[task.status];
      b.append(key, title, status);
      if (task.dueDate) {
        const due = document.createElement('span');
        due.className = 'home-due';
        due.textContent = `Due ${task.dueDate}`;
        b.append(due);
      }
      li.append(b);
      ul.append(li);
    }
    s.append(ul);
    return s;
  }

  function foldersSection(p: Project): HTMLElement {
    const s = section('Folders', p.folders.length);
    if (p.folders.length === 0) {
      s.append(hint('No folders linked yet.'));
    } else {
      const ul = document.createElement('ul');
      ul.className = 'home-folders';
      ul.setAttribute('aria-label', 'Folders');
      for (const folder of p.folders) {
        const li = document.createElement('li');
        const b = button(folder.path, `folder:${folder.path}`, () => {
          void openFolder(folder.path).catch(onError);
        });
        b.className = 'home-item folder-path';
        b.title = 'Show in the file manager';
        b.setAttribute(
          'aria-label',
          `Open ${folder.path} in the file manager${folder.missing ? ' (not found)' : ''}`,
        );
        li.append(b);
        if (folder.missing) {
          const missing = document.createElement('span');
          missing.className = 'badge';
          missing.textContent = 'Not found';
          missing.title = 'This folder is not on this computer right now.';
          li.append(missing);
        }
        ul.append(li);
      }
      s.append(ul);
    }
    const link = button('Link folder…', 'link-folder', editProjects);
    link.className = 'link-folder';
    s.append(link);
    return s;
  }

  function runsSection(p: Project): HTMLElement {
    const s = section('Claude Code runs', undefined);
    if (!runs || !runLinks) return s;
    const start = button('Start run…', 'start-run', () => runs.start(p.id));
    start.className = 'home-run-start';
    const all = button('All runs', 'all-runs', () => runs.showAll());
    all.className = 'home-runs-all';
    if (p.folders.length === 0) {
      // Claude Code works in a linked folder: say so instead of failing.
      start.disabled = true;
      s.append(hint('Link a folder to start a run in it.'));
    }
    const actions = document.createElement('div');
    actions.className = 'home-runs-actions';
    actions.append(start, all);
    s.append(runLinks.element, actions);
    return s;
  }

  const heading = document.createElement('h1');
  heading.tabIndex = -1;
  const edit = button('Edit project', 'edit', editProjects);
  edit.className = 'home-edit';
  const head = document.createElement('header');
  head.className = 'home-head';
  head.append(heading, edit);
  const body = document.createElement('div');
  body.className = 'home-body';
  root.replaceChildren(head, body);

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
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const focus = body.contains(active) ? active?.dataset.focusKey : undefined;
    heading.textContent = p.icon ? `${p.icon} ${p.name}` : p.name;
    body.replaceChildren(
      pagesSection(p.id),
      tasksSection(p.id),
      ...(runs ? [runsSection(p)] : []),
      foldersSection(p),
    );
    // A failed load shows nothing new; a reconnect loads again.
    void runLinks?.show({ projectId: p.id }).catch(() => {});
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
      render();
      heading.focus();
    },
    hide() {
      root.hidden = true;
      pressing = false;
      renderLater = false;
      void runLinks?.show(undefined);
    },
    get visible() {
      return !root.hidden;
    },
    render,
    async catchUp() {
      if (!root.hidden) await runLinks?.refresh();
    },
  };
}
