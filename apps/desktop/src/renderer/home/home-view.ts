import type { Shortcut, ShortcutTarget, Task } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { dayTasks, localDay } from '../daily-note.ts';
import { button, el } from '../dom.ts';
import type { MainAreaView, MainViewSpec } from '../main-view.ts';
import { everyMidnight } from '../midnight.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { attentionRuns } from '../runs/run-attention.ts';
import { createRunLinks } from '../runs/run-links.ts';
import { createViewHead } from '../view-head.ts';
import { createHomeCapture } from './home-capture.ts';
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
  before: 'open-search',
  region: 'Home',
  className: 'view',
  needsHost: true,
};

/** When the user last left Home; runs that ended since then show there. */
export const HOME_LEFT_KEY = 'ariadne:home-left';
/** On a first visit, runs that ended in the last day show. */
const FIRST_VISIT_MS = 24 * 60 * 60 * 1000;
/** Most runs Home lists. */
export const HOME_RUNS = 8;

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

/** Redraws inside `area`, then focuses the row (by `data-focus-key`) that had focus. */
function keepingFocus(area: HTMLElement, redraw: () => void): void {
  const focused = area.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).dataset.focusKey
    : undefined;
  redraw();
  if (focused) {
    area
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focused)}"]`)
      ?.focus();
  }
}

export interface HomeOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Every task as last loaded, and whether they have loaded once. */
  tasks(): readonly Task[];
  tasksReady(): boolean;
  /** Loads the tasks again, after one was made here. */
  loadTasks(): Promise<void>;
  /** Opens a page, task or conversation. */
  open(target: ShortcutTarget): void;
  openTasks(): void;
  openRun(id: string): void;
  showRuns(): void;
  openToday(): void;
  /** Where the time of the last visit is kept. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  now?: () => Date;
  onError(error: unknown): void;
}

export interface HomeView extends MainAreaView<never> {
  show(): void;
  /** Draws the tasks again, for example after they loaded. */
  render(): void;
  /** Takes the latest Recent list. */
  setRecent(recent: readonly Shortcut[]): void;
}

/**
 * Home, where the app opens: tasks overdue and due today, runs that wait on
 * the user or ended since the last visit, recent pages and conversations,
 * and a capture box. It draws from what the window already loaded, except
 * the runs, which it lists and follows itself.
 */
export function createHomeView(options: HomeOptions): HomeView {
  const { root, api, storage = localStorage, now = () => new Date() } = options;
  let visible = false;
  /** Undefined until Recent first arrives, so Home doesn't claim it is empty. */
  let recent: readonly Shortcut[] | undefined;
  /** Whether this visit's runs list arrived, so leaving counts as having seen it. */
  let runsSeen = false;
  /** Runs that ended after this show; set each time Home opens. */
  let since = now().toISOString();
  /** What the lists showed when last drawn, to skip redraws that change nothing. */
  let drawn = '';

  const today = button("Today's note", () => options.openToday(), {
    className: 'quiet small',
    title: "Open today's daily note (Ctrl D)",
  });
  const head = createViewHead(today);
  head.title.textContent = 'Home';
  const date = el('p', { className: 'home-date' });
  const capture = createHomeCapture({
    api,
    saved: (kind) => {
      // The host doesn't tell this window about its own changes.
      if (kind === 'task') void options.loadTasks().catch(options.onError);
    },
  });
  const runLinks = createRunLinks({
    api,
    openRun: (id) => options.openRun(id),
    label: 'Agent runs',
    empty: 'No runs need you, and none ended since your last visit.',
    limit: HOME_RUNS,
    pick: (runs) => attentionRuns(runs, since),
  });
  const allRuns = button('All runs', () => options.showRuns(), {
    className: 'quiet small home-runs-all',
  });
  const tasksArea = el('div');
  const recentArea = el('div');
  const body = el(
    'div',
    { className: 'home-body' },
    tasksArea,
    homeSection('Agent runs', runLinks.element, allRuns),
    recentArea,
  );
  root.replaceChildren(head.element, date, capture.element, body);
  const guard = holdWhilePressed(body, render);

  function render(): void {
    if (!visible || guard.held()) return;
    const day = localDay(now());
    const ready = options.tasksReady();
    const { overdue, due } = dayTasks(options.tasks(), day, day);
    const shown = JSON.stringify([
      day,
      ready,
      [overdue, due].map((list) =>
        list.map((t) => [t.id, t.key, t.title, t.dueDate]),
      ),
      recent && recentItems(recent),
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
          openTasks: () => options.openTasks(),
        }),
      );
      recentArea.replaceChildren(recentSection(recent, open));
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
      since =
        storage.getItem(HOME_LEFT_KEY) ??
        new Date(now().getTime() - FIRST_VISIT_MS).toISOString();
      visible = true;
      root.hidden = false;
      render();
      head.title.focus();
      runsSeen = false;
      void runLinks
        .show({})
        .then(() => {
          if (visible) runsSeen = true;
        })
        .catch(options.onError);
    },
    hide() {
      if (!visible) return;
      visible = false;
      root.hidden = true;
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
