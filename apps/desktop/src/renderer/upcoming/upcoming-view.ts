import {
  localDay,
  upcoming,
  upcomingDays,
  type Project,
  type Task,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { createTaskDues, saveWithHost } from '../task-dates/task-dues.ts';
import { sourceEventDetails } from '../calendars/calendar-layer.ts';
import {
  createCalendarSource,
  type CalendarSource,
} from '../calendars/calendar-source.ts';
import type { EventApi } from '../calendars/event-details.ts';
import { eventsByDay } from '../calendars/day-events.ts';
import { el, keepingFocus } from '../dom.ts';
import { createEmptyState } from '../empty-state.ts';
import type { MainAreaView } from '../main-view.ts';
import type { ShowNotice } from '../notice.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { TASK_MOVE_HINT } from '../tasks/task-calendar.ts';
import { createTaskDrag } from '../tasks/task-drag.ts';
import { createTodayChanges } from '../today/today-changes.ts';
import { createViewHead } from '../view-head.ts';
import {
  createVirtualList,
  type VirtualList,
} from '../virtual-list/virtual-list.ts';
import { upcomingActions } from './upcoming-actions.ts';
import { drawRow, MOVE_HINT_ID, type RowScope } from './upcoming-row-dom.ts';
import { upcomingRows, type UpcomingRow } from './upcoming-rows.ts';

/** How often the view checks whether midnight passed. */
const TICK_MS = 60_000;

export interface UpcomingViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'> & EventApi;
  /** Every task outside archived projects, as the window last loaded them. */
  tasks(): readonly Task[];
  /** False until tasks have loaded once, so the view doesn't claim it is empty. */
  tasksReady(): boolean;
  /** The project the sidebar shows, or undefined for All projects. */
  project(): string | undefined;
  projects(): readonly Project[];
  openTask(id: string): void;
  /** Opens a page: an event's meeting note. */
  openPage(id: string): void;
  /** Takes tasks this window changed: the host tells only other windows. */
  takeTasks(changed: readonly Task[]): void;
  loadTasks(): Promise<void>;
  /** Opens Settings at Calendars. */
  addCalendar(): void;
  showNotice: ShowNotice;
  onError(error: unknown): void;
  now?: () => Date;
}

export interface UpcomingView extends MainAreaView<never> {
  show(): void;
  /** Draws again, after tasks, projects or the project shown changed. */
  render(): void;
}

/**
 * Upcoming: what is coming, at a glance. Each of the next seven days lists
 * its events and the tasks due, with Overdue above and Later, by week,
 * below. A task moves to another day by dragging it there or with Alt and
 * an arrow key, and is ticked off in place.
 */
export function createUpcomingView(options: UpcomingViewOptions): UpcomingView {
  const { root, api } = options;
  const now = options.now ?? (() => new Date());
  const today = () => localDay(now());
  let visible = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  /** What the list shows now, to skip redraws that change nothing. */
  let drawn: string | undefined;
  /** Rows shown now, in order, for moving between tasks with the arrows. */
  let shownRows: UpcomingRow[] = [];
  /** Tasks ticked off under Overdue: they stay until the view is left. */
  const kept = keptForTheDay();

  const source = createCalendarSource({
    api,
    onError: options.onError,
    changed: () => render(),
  });
  const frame = createFrame(root, source, options);
  const drag = upcomingDrag(root, render);
  const guard = holdWhilePressed(frame.list, () => render());
  const dues = createTaskDues({
    save: saveWithHost(api, (task) => options.takeTasks([task])),
    reload: options.loadTasks,
    tell: options.showNotice,
    onError: options.onError,
    changed: () => render(),
  });
  const changes = createTodayChanges({
    api,
    tasks: options.tasks,
    today,
    take: options.takeTasks,
    reload: options.loadTasks,
    redraw: () => render(),
    onError: options.onError,
  });

  const actions = upcomingActions(options, frame.list, changes, {
    today,
    render,
  });

  /** Every task of the project shown, with changes on their way. */
  function shownTasks(): Task[] {
    const project = options.project();
    return changes
      .shown()
      .filter((task) => project === undefined || task.projectId === project)
      .map((task) => ({ ...task, dueDate: dues.dueOf(task) }));
  }

  const scope = (day: string): RowScope =>
    rowScope({
      options,
      day,
      drag,
      shownTasks,
      finish: (task, done) => {
        if (done && task.dueDate !== null && task.dueDate < day)
          kept.on(day).add(task.id);
        changes.finish(task, done);
      },
      move: (task, to) => dues.move(task, to),
    });

  /** What rows drawn by the current render can do. */
  let drawScope: RowScope | undefined;
  const list = createVirtualList<UpcomingRow>({
    container: frame.list,
    key: (row) => row.key,
    render: (row) => drawRow(row, (drawScope ??= scope(today()))),
    spacer: () => el('li', { className: 'upcoming-spacer' }),
    rowHeight: 32,
  });

  function render(): void {
    if (!visible || drag.id || guard.held() || actions.menuOpen) return;
    const day = today();
    const days = upcomingDays(day);
    source.want(day, days.at(-1) ?? day);
    frame.showCalendars(source);
    if (!options.tasksReady()) {
      if (drawn === 'loading') return;
      drawn = 'loading';
      frame.showLoading(true);
      return;
    }
    frame.showLoading(false);
    const events = eventsByDay(source.events, source.calendars, days);
    const groups = upcoming(shownTasks(), day, { keep: kept.on(day) });
    const rows = upcomingRows(groups, events, day);
    frame.details.render();
    const key = drawKey(rows, day, options);
    if (key === drawn) return;
    drawn = key;
    shownRows = rows;
    frame.showNothing(rows);
    drawScope = scope(day);
    drawKeepingFocus(frame.list, list, rows);
  }

  moveFocusByArrows(frame.list, list, () => shownRows);

  return {
    get visible() {
      return visible;
    },
    show() {
      visible = true;
      root.hidden = false;
      drawn = undefined;
      render();
      frame.title.focus();
      clearInterval(timer);
      // A new day moves every row: the drawn key holds the day.
      timer = setInterval(render, TICK_MS);
    },
    hide() {
      visible = false;
      actions.close();
      root.hidden = true;
      clearInterval(timer);
      drag.endStray();
      frame.details.close();
      source.pause();
      kept.on('').clear();
    },
    render,
    dataChanged: render,
  };
}

function upcomingDrag(root: HTMLElement, render: () => void) {
  return createTaskDrag(root, () => {
    for (const target of root.querySelectorAll('.drop-target'))
      target.classList.remove('drop-target');
    render();
  });
}

/** Ids kept for one day: asked for another day, the set starts empty. */
function keptForTheDay(): { on(day: string): Set<string> } {
  let ids = new Set<string>();
  let kept = '';
  return {
    on(day) {
      if (day !== kept) ids = new Set();
      kept = day;
      return ids;
    },
  };
}

/** What a task row can do, for the project shown on `day`. */
function rowScope({
  options,
  day,
  drag,
  shownTasks,
  finish,
  move,
}: {
  options: Pick<UpcomingViewOptions, 'project' | 'projects' | 'openTask'>;
  day: string;
  drag: RowScope['drag'];
  shownTasks(): Task[];
  finish: RowScope['finish'];
  move: RowScope['move'];
}): RowScope {
  const names = new Map(options.projects().map((p) => [p.id, p.name]));
  const all = options.project() === undefined;
  return {
    drag,
    today: day,
    projectName: (task) =>
      all && task.projectId ? names.get(task.projectId) : undefined,
    openTask: options.openTask,
    finish,
    move,
    drop: (id, to) => {
      const task = shownTasks().find((candidate) => candidate.id === id);
      if (task) move(task, to);
    },
  };
}

/** The buttons Up and Down move between: tasks and events. */
const ROW_BUTTONS = '.upcoming-open, .event-open';

/** Up and Down move between tasks and events, drawing the next one if need be. */
function moveFocusByArrows(
  container: HTMLElement,
  list: VirtualList<UpcomingRow>,
  rows: () => readonly UpcomingRow[],
): void {
  container.addEventListener('keydown', (event) => {
    const step = arrowStep(event);
    const from = (event.target as HTMLElement).closest<HTMLElement>(ROW_BUTTONS)
      ?.dataset.focusKey;
    if (!step || !from) return;
    const shown = rows();
    let index = shown.findIndex((row) => row.key === from) + step;
    const kind = (at: number) => shown[at]?.kind;
    while (shown[index] && kind(index) !== 'task' && kind(index) !== 'event')
      index += step;
    const next = shown[index];
    if (!next) return;
    event.preventDefault();
    list.reveal(next.key)?.querySelector<HTMLElement>(ROW_BUTTONS)?.focus();
  });
}

/**
 * Draws `rows`, keeping focus on the row that had it. A task moved far
 * (a week on, into Later) may land outside the rows drawn: it is drawn
 * and focused there.
 */
function drawKeepingFocus(
  container: HTMLElement,
  list: VirtualList<UpcomingRow>,
  rows: readonly UpcomingRow[],
): void {
  const focused = container.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).dataset.focusKey
    : undefined;
  keepingFocus(container, () => list.setItems(rows));
  if (!focused || container.contains(document.activeElement)) return;
  const rowKey = focused.replace(/:(done|more)$/, '');
  if (!rows.some((row) => row.key === rowKey)) return;
  list
    .reveal(rowKey)
    ?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focused)}"]`)
    ?.focus();
}

/** -1 for a plain Up, 1 for a plain Down. */
function arrowStep(event: KeyboardEvent): -1 | 1 | undefined {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return undefined;
  if (event.key === 'ArrowUp') return -1;
  return event.key === 'ArrowDown' ? 1 : undefined;
}

/** What the list shows, so a redraw that changes nothing is skipped. */
function drawKey(
  rows: readonly UpcomingRow[],
  day: string,
  options: Pick<UpcomingViewOptions, 'project' | 'projects'>,
): string {
  return JSON.stringify([
    day,
    options.project(),
    // Rows name projects under All projects: a rename redraws them.
    options.projects().map((p) => p.name),
    rows.map(rowSignature),
  ]);
}

/** What a row shows, for `drawKey`. */
function rowSignature(row: UpcomingRow): unknown {
  switch (row.kind) {
    case 'task': {
      const { key, title, status, dueDate, projectId } = row.task;
      return [row.key, key, title, status, dueDate, projectId];
    }
    case 'event': {
      const { event, time, calendar } = row.shown;
      return [row.key, event.title, event.location, time, calendar.color];
    }
    case 'head':
      return [row.key, row.title, row.detail];
    case 'empty':
      return row.key;
  }
}

/** The parts around the list: the header, states, the move hint and event details. */
function createFrame(
  root: HTMLElement,
  source: CalendarSource,
  options: Pick<
    UpcomingViewOptions,
    'api' | 'addCalendar' | 'openPage' | 'onError'
  >,
) {
  const head = createViewHead();
  head.title.textContent = 'Upcoming';
  const noCalendars = createEmptyState({
    text: 'Add a calendar to see your meetings here beside your tasks.',
    action: { label: 'Add a calendar', run: () => options.addCalendar() },
    compact: true,
    hidden: true,
  });
  const failed = createEmptyState({
    text: 'Your calendars could not be loaded.',
    action: { label: 'Try again', run: () => source.retry() },
    compact: true,
    hidden: true,
  });
  const nothing = createEmptyState({
    text: 'Nothing is due in the next seven days. Use + beside a day to add a task.',
    compact: true,
    hidden: true,
  });
  const loading = el('p', {
    className: 'hint',
    textContent: 'Loading…',
    hidden: true,
  });
  const hint = el('p', {
    id: MOVE_HINT_ID,
    className: 'visually-hidden',
    textContent:
      TASK_MOVE_HINT + ' Press Ctrl+T to add to Today or remove from Today.',
  });
  const list = el('ul', { className: 'upcoming-list' });
  list.setAttribute('aria-label', 'Upcoming');
  root.append(
    head.element,
    noCalendars.element,
    failed.element,
    nothing.element,
    loading,
    hint,
    list,
  );
  const details = sourceEventDetails(source, {
    api: options.api,
    openPage: (id) => options.openPage(id),
    onError: options.onError,
    area: list,
    into: root,
  });
  return {
    title: head.title,
    list,
    details,
    showCalendars({
      ready,
      failed: down,
      calendars,
    }: {
      ready: boolean;
      failed: boolean;
      calendars: readonly unknown[];
    }) {
      noCalendars.show(ready && !down && calendars.length === 0);
      failed.show(down);
    },
    showLoading(shown: boolean) {
      loading.hidden = !shown;
      list.hidden = shown;
      list.setAttribute('aria-busy', String(shown));
    },
    /** Says nothing is due when the seven days hold no task or event. */
    showNothing(rows: readonly UpcomingRow[]) {
      nothing.show(
        !rows.some(
          (row) =>
            row.kind === 'event' || (row.kind === 'task' && row.part === 'day'),
        ),
      );
    },
  };
}
