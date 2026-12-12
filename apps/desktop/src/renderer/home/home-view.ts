import type {
  Project,
  RecentItem,
  ShortcutTarget,
  Task,
} from '@ariadne/contracts';
import { inArchivedProject, outsideArchived } from '../archived-projects.ts';
import type { Shell } from '../shell.ts';
import { createAgenda } from '../agenda/agenda-section.ts';
import type { EventApi } from '../calendars/event-details.ts';
import { dayTasks, localDay } from '../daily-note.ts';
import { button, el, keepingFocus } from '../dom.ts';
import type { MainAreaView, MainViewSpec } from '../main-view.ts';
import { everyMidnight } from '../midnight.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { createRunLinks } from '../runs/run-links.ts';
import { createTodaySection } from '../today/today-section.ts';
import { createViewHead } from '../view-head.ts';
import { createHomeCapture } from './home-capture.ts';
import { createHomeMail } from './home-mail.ts';
import { createSetupGuide, type SetupGuideOptions } from './setup-guide.ts';
import {
  homeSection,
  recentItems,
  recentSection,
  taskSections,
} from './home-lists.ts';

export const HOME_VIEW: MainViewSpec = {
  name: 'home',
  label: 'Home',
  title: 'What needs you today',
  region: 'Home',
  className: 'view',
  needsHost: true,
};

/** When the user last left Home; runs that ended since then show there. */
export const HOME_LEFT_KEY = 'ariadne:home-left';
/** On a first visit, runs that ended in the last day show. */
const FIRST_VISIT_MS = 24 * 60 * 60 * 1000;
/** Most runs Home lists. */
const HOME_RUNS = 8;

/**
 * Whether the window should open Home now: on its first connection to the
 * host, unless the user already chose another view. A reconnect never
 * switches views.
 */
export function opensHome(
  firstConnection: boolean,
  shownView: string | undefined,
): boolean {
  return firstConnection && shownView === undefined;
}

/**
 * When the user last left Home, as an ISO time: runs that ended since then
 * show. A day ago on a first visit, or when the kept time can't be read.
 */
function lastVisit(storage: Pick<Storage, 'getItem'>, now: Date): string {
  const left = Date.parse(storage.getItem(HOME_LEFT_KEY) ?? '');
  const since = Number.isNaN(left) ? now.getTime() - FIRST_VISIT_MS : left;
  return new Date(since).toISOString();
}

export interface HomeOptions {
  root: HTMLElement;
  api: SetupGuideOptions['api'] & EventApi;
  /** Every task as last loaded, and whether they have loaded once. */
  tasks(): readonly Task[];
  /** Whether a Recent item is left out: a page of an archived project. */
  leftOut?(item: RecentItem): boolean;
  /** Projects the capture box's `#Name` can pick. */
  projects(): readonly Project[];
  tasksReady(): boolean;
  /** Loads the tasks again, after one was made here. */
  loadTasks(): Promise<void>;
  /** Takes tasks changed here: the host tells only other windows. */
  takeTasks(changed: readonly Task[]): void;
  /** Opens a page, task or conversation. */
  open(target: ShortcutTarget): void;
  openTasks(): void;
  openUpcoming(projectId: string | null): void;
  refreshTrash(): void;
  openRun(id: string): void;
  showRuns(): void;
  openToday(): void;
  /** Opens Projects, for the first-start guide. */
  editProjects(): void;
  /** Opens Mail, on a message when given one. */
  openMail(id?: number): void;
  /** Opens Settings at Calendars, where the first calendar is added. */
  addCalendar(): void;
  /** Where the time of the last visit is kept. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  now?: () => Date;
  onError(error: unknown): void;
}

// Home spans projects. Upcoming follows the sidebar, so clear a filter
// that would hide the task whose link brought the user there.
export function homeProjectScope(shell: Shell) {
  return {
    tasks: () => outsideArchived(shell.taskList, shell.archivedProjects),
    leftOut: (item: RecentItem) => inArchivedProject(shell, item),
    projects: () => shell.projects,
    openUpcoming(projectId: string | null) {
      if (shell.selectedProject && shell.selectedProject !== projectId)
        shell.commands.run('project.all');
      shell.showView('upcoming');
    },
  };
}

export interface HomeView extends MainAreaView<never> {
  /** Settles once Home's runs are listed. */
  show(): Promise<void>;
  /** Draws the tasks again, for example after they loaded. */
  render(): void;
  /** Takes the latest Recent list. */
  setRecent(recent: readonly RecentItem[]): void;
}

/** Home's header, its date, the first-start guide and the capture box. */
function createHomeTop(
  options: HomeOptions,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
) {
  const { api } = options;
  const today = button("Today's note", () => options.openToday(), {
    className: 'quiet small',
    title: "Open today's daily note (Ctrl D)",
  });
  const head = createViewHead(today);
  head.title.textContent = 'Home';
  const date = el('p', { className: 'home-date' });
  const guide = createSetupGuide({
    api,
    editProjects: () => options.editProjects(),
    openPage: (id) => options.open({ kind: 'page', id }),
    afterHide: () => head.title.focus(),
    storage,
    onError: options.onError,
  });
  const capture = createHomeCapture({
    api,
    storage,
    projects: () => options.projects(),
    now: options.now ?? (() => new Date()),
    open: options.open,
    openUpcoming: options.openUpcoming,
    undone: () => {
      options.refreshTrash();
      void options.loadTasks().catch(options.onError);
    },
    saved: (kind) => {
      // The host doesn't tell this window about its own changes.
      if (kind === 'task') void options.loadTasks().catch(options.onError);
      guide.render();
    },
  });
  return {
    head,
    date,
    guide,
    capture,
    parts: [head.element, date, guide.element, capture.element],
  };
}

/**
 * Today's events, unread mail and the tasks chosen for today, which Home
 * loads and follows itself.
 */
function createHomeFeeds(options: HomeOptions, now: () => Date) {
  const { api, onError } = options;
  return {
    agenda: createAgenda({
      api,
      className: 'home-section',
      openPage: (id) => options.open({ kind: 'page', id }),
      addCalendar: () => options.addCalendar(),
      onError,
      now,
    }),
    mail: createHomeMail({
      api,
      openMail: (id) => options.openMail(id),
      onError,
    }),
    today: createTodaySection({
      className: 'home-section',
      api,
      tasks: () => options.tasks(),
      ready: () => options.tasksReady(),
      today: () => localDay(now()),
      take: (changed) => options.takeTasks(changed),
      reload: () => options.loadTasks(),
      openTask: (id) => options.open({ kind: 'task', id }),
      openTasks: () => options.openTasks(),
      onError,
    }),
  };
}

/**
 * Home, where the app opens: today's events, tasks overdue and due today,
 * unread mail, runs that wait on the user or ended since the last visit,
 * recent pages and conversations, a capture box and, in a new workspace,
 * the first-start guide. Tasks and Recent come from what the window already
 * loaded; events, mail and runs it loads and follows itself.
 */
export function createHomeView(options: HomeOptions): HomeView {
  const { root, api, storage = localStorage, now = () => new Date() } = options;
  let visible = false;
  /** Undefined until Recent first arrives, so Home doesn't claim it is empty. */
  let recent: readonly RecentItem[] | undefined;
  /** Whether this visit's runs list arrived, so leaving counts as having seen it. */
  let runsSeen = false;
  /** What the lists showed when last drawn, to skip redraws that change nothing. */
  let drawn = '';

  const { head, date, guide, capture, parts } = createHomeTop(options, storage);
  const runLinks = createRunLinks({
    api,
    openRun: (id) => options.openRun(id),
    label: 'Agent runs',
    empty: 'No runs need you, and none ended since your last visit.',
    limit: HOME_RUNS,
  });
  const allRuns = button('All runs', () => options.showRuns(), {
    className: 'quiet small home-runs-all',
  });
  const { agenda, mail, today } = createHomeFeeds(options, now);
  const tasksArea = el('div');
  const recentArea = el('div');
  const body = el(
    'div',
    { className: 'home-body' },
    agenda.element,
    today.element,
    tasksArea,
    mail.element,
    homeSection('Agent runs', runLinks.element, allRuns),
    recentArea,
  );
  root.replaceChildren(...parts, body, agenda.dialog);
  const guard = holdWhilePressed(body, render);

  function render(): void {
    if (!visible) return;
    today.render();
    if (guard.held()) return;
    const day = localDay(now());
    const ready = options.tasksReady();
    const { overdue, due } = dayTasks(options.tasks(), day, day);
    const listed = recent?.filter((item) => !options.leftOut?.(item));
    const shown = JSON.stringify([
      day,
      ready,
      [overdue, due].map((list) =>
        list.map((t) => [t.id, t.key, t.title, t.dueDate, t.status]),
      ),
      listed && recentItems(listed),
    ]);
    if (shown === drawn) return;
    drawn = shown;
    date.textContent = now().toLocaleDateString(undefined, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    const open = (target: ShortcutTarget) => options.open(target);
    keepingFocus(body, () => {
      tasksArea.replaceChildren(
        ...taskSections({
          overdue,
          due,
          ready,
          open,
          today: day,
          openTasks: () => options.openTasks(),
        }),
      );
      recentArea.replaceChildren(recentSection(listed, open));
    });
  }

  /**
   * Keeps the time Home was left, so the next visit lists what ended since.
   * Only once the runs showed: leaving before they arrived saw none of them.
   */
  function remember(): void {
    if (runsSeen) storage.setItem(HOME_LEFT_KEY, now().toISOString());
  }

  window.addEventListener('beforeunload', () => {
    if (visible) remember();
  });
  everyMidnight(render);

  return {
    get visible() {
      return visible;
    },
    show() {
      const since = lastVisit(storage, now());
      visible = true;
      root.hidden = false;
      render();
      guide.show();
      agenda.show();
      mail.show();
      head.title.focus();
      runsSeen = false;
      // Returned, so Diagnostics times Home until its runs are listed.
      return runLinks
        .show({ attentionSince: since })
        .then(() => {
          if (visible) runsSeen = true;
        })
        .catch(options.onError);
    },
    hide() {
      if (!visible) return;
      visible = false;
      root.hidden = true;
      capture.hide();
      guide.hide();
      agenda.hide();
      mail.hide();
      remember();
      // Hidden, Home follows no runs; the next visit lists them again.
      void runLinks.show(undefined);
    },
    catchUp: () => (visible ? runLinks.refresh() : Promise.resolve()),
    render,
    setRecent(list) {
      recent = list;
      render();
    },
  };
}
