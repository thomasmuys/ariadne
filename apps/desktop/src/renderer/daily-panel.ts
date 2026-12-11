import type { DailyNote, Task } from '@ariadne/contracts';
import { createAgenda } from './agenda/agenda-section.ts';
import type { CalendarApi } from './calendars/calendar-source.ts';
import type { EventApi } from './calendars/event-details.ts';
import { dayTasks, neighbours } from './daily-note.ts';
import { el } from './dom.ts';
import { createEmptyState } from './empty-state.ts';
import { holdWhilePressed } from './press-guard.ts';
import { icon, type IconName } from './icons.ts';

export interface DailyPanelOptions {
  root: HTMLElement;
  /** For today's events. */
  api: CalendarApi & EventApi;
  openTask(id: string): void;
  /** Opens a page: an event's meeting note. */
  openPage(id: string): void;
  /** Opens the note for a day. */
  goTo(note: DailyNote): void;
  /** Opens today's note, making it if needed. */
  openToday(): void;
  /** Opens the task view, where the first task is added. */
  openTasks(): void;
  /** Today's chosen tasks, which show on today's note only. */
  today: { readonly element: HTMLElement; render(): void };
  onError(error: unknown): void;
}

/** What a daily note's panel shows. */
export interface DailyState {
  day: string;
  today: string;
  notes: readonly DailyNote[];
  tasks: readonly Task[];
  /** False until tasks have loaded, so the lists don't claim there are none. */
  tasksReady: boolean;
}

export interface DailyPanel {
  /** Shows the bar, today's events and the task lists for `day`'s note. */
  show(state: DailyState): void;
  hide(): void;
}

/**
 * The part of a daily note that isn't the page itself: buttons to the
 * previous and next notes, today's events on today's note, and the day's
 * tasks. The lists follow the events and tasks as they change; they are not
 * stored in the page.
 */
export function createDailyPanel(options: DailyPanelOptions): DailyPanel {
  const { root, goTo } = options;
  const previous = navButton('Previous', 'previous', 'chevronLeft');
  const today = navButton('Today', 'today');
  const next = navButton('Next', 'next', undefined, 'chevronRight');
  const nav = el('div', { className: 'daily-nav' }, previous, today, next);
  const lists = el('div', { className: 'daily-tasks' });
  // Without a calendar, the agenda stays hidden: Home offers to add one.
  const agenda = createAgenda({
    api: options.api,
    className: 'daily-agenda',
    openPage: (id) => options.openPage(id),
    onError: options.onError,
  });
  root.replaceChildren(
    nav,
    agenda.element,
    options.today.element,
    lists,
    agenda.dialog,
  );

  let targets: ReturnType<typeof neighbours> = {
    previous: undefined,
    next: undefined,
  };
  previous.addEventListener('click', () => {
    if (targets.previous) goTo(targets.previous);
  });
  next.addEventListener('click', () => {
    if (targets.next) goTo(targets.next);
  });
  today.addEventListener('click', () => options.openToday());

  let shown: DailyState | undefined;
  /** What the lists show, to skip redraws that would change nothing. */
  let drawn: string | undefined;
  // A redraw waits for the pointer to come up, so a click isn't lost.
  const guard = holdWhilePressed(lists, drawLists);

  function drawLists(): void {
    if (!shown || guard.held()) return;
    const { key, build } = taskLists(shown, options);
    if (key === drawn) return;
    drawn = key;
    // Keep focus on the task it was on when the lists redraw.
    const focused = lists.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.taskId
      : undefined;
    lists.replaceChildren(...build());
    if (focused) {
      (
        lists.querySelector<HTMLElement>(
          `[data-task-id="${CSS.escape(focused)}"]`,
        ) ?? lists.querySelector<HTMLElement>('button')
      )?.focus();
    }
  }

  return {
    show(state) {
      targets = neighbours(state.notes, state.day);
      previous.disabled = !targets.previous;
      next.disabled = !targets.next;
      previous.title = targets.previous
        ? `Note for ${targets.previous.date}`
        : 'No earlier note';
      next.title = targets.next
        ? `Note for ${targets.next.date}`
        : 'No later note';
      const isToday = state.day === state.today;
      if (isToday) agenda.show();
      else agenda.hide();
      options.today.element.hidden = !isToday;
      if (isToday) options.today.render();
      shown = state;
      drawLists();
      root.hidden = false;
    },
    hide() {
      root.hidden = true;
      agenda.hide();
      shown = undefined;
      targets = { previous: undefined, next: undefined };
    },
  };
}

function navButton(
  text: string,
  name: string,
  before?: IconName,
  after?: IconName,
): HTMLButtonElement {
  // Arrows are decoration; screen readers hear only the word.
  return el(
    'button',
    { type: 'button', className: `with-icon daily-${name}` },
    ...(before ? [icon(before)] : []),
    text,
    ...(after ? [icon(after)] : []),
  );
}

/** The task lists for a state: a key that changes with what they show. */
function taskLists(
  { day, today, tasks, tasksReady }: DailyState,
  actions: Pick<DailyPanelOptions, 'openTask' | 'openTasks'>,
): { key: string; build: () => HTMLElement[] } {
  if (!tasksReady) {
    return {
      key: 'loading',
      build: () => [
        el('p', { className: 'daily-empty', textContent: 'Loading tasks…' }),
      ],
    };
  }
  const isToday = day === today;
  const { overdue, due, done } = dayTasks(tasks, day, today);
  const key = JSON.stringify([
    isToday,
    ...[due, overdue, done].map((list) =>
      list.map((t) => [t.id, t.key, t.title, t.dueDate]),
    ),
  ]);
  const none = [due, overdue, done].every((list) => list.length === 0);
  const open = (id: string) => actions.openTask(id);
  const build = () =>
    none
      ? [nothingThisDay(isToday, () => actions.openTasks())]
      : [
          section({
            heading: isToday ? 'Due today' : 'Due',
            tasks: due,
            empty: isToday ? 'Nothing due today.' : 'Nothing was due.',
            kind: 'due',
            open,
          }),
          section({
            heading: 'Overdue',
            tasks: overdue,
            kind: 'overdue',
            open,
          }),
          section({
            heading: isToday ? 'Done today' : 'Done',
            tasks: done,
            kind: 'done',
            open,
          }),
        ].filter((element) => element !== undefined);
  return { key, build };
}

/** A list of tasks under a heading; nothing when empty without `empty`. */
function section({
  heading,
  tasks,
  empty,
  kind,
  open,
}: {
  heading: string;
  tasks: readonly Task[];
  /** What it says when there are none; left out, it doesn't show. */
  empty?: string;
  kind: string;
  open: (id: string) => void;
}): HTMLElement | undefined {
  if (tasks.length === 0 && empty === undefined) return undefined;
  const id = `daily-${kind}-heading`;
  const element = el(
    'section',
    { className: `daily-${kind}` },
    el('h2', { id, textContent: heading }),
  );
  element.setAttribute('aria-labelledby', id);
  if (empty !== undefined && tasks.length === 0) {
    element.append(el('p', { className: 'daily-empty', textContent: empty }));
    return element;
  }
  const items = tasks.map((task) => {
    const item = el(
      'button',
      { type: 'button' },
      el('span', { className: 'task-key', textContent: task.key }),
      ' ',
      el('span', { className: 'label', textContent: task.title || 'Untitled' }),
    );
    item.dataset.taskId = task.id;
    if (kind === 'overdue' && task.dueDate) {
      item.append(
        ' ',
        el('span', {
          className: 'daily-when',
          textContent: `due ${task.dueDate}`,
        }),
      );
    }
    item.addEventListener('click', () => open(task.id));
    return el('li', {}, item);
  });
  element.append(el('ul', {}, ...items));
  return element;
}

/** One empty state instead of empty lists, on a day without tasks. */
function nothingThisDay(isToday: boolean, openTasks: () => void): HTMLElement {
  // Compact: the task box around it is already the frame.
  return createEmptyState(
    isToday
      ? {
          compact: true,
          text: 'Nothing due today. Tasks due today, and the ones you finish, show up here.',
          action: { label: 'Open tasks', run: openTasks },
        }
      : { compact: true, text: 'No tasks were due or finished on this day.' },
  ).element;
}
