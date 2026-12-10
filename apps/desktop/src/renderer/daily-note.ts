import type { DailyNote, Task } from '@ariadne/contracts';
import { createEmptyState } from './empty-state.ts';

const pad = (n: number) => String(n).padStart(2, '0');

/** The calendar day `date` falls on here, as `YYYY-MM-DD`. */
export function localDay(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A daily note's title, such as `Wednesday 9 December 2026`. */
export function dailyTitle(day: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(`${day}T00:00:00Z`))
    .replace(',', '');
}

/** The notes just before and just after `day`, if there are any. */
export function neighbours(
  notes: readonly DailyNote[],
  day: string,
): { previous: DailyNote | undefined; next: DailyNote | undefined } {
  let previous: DailyNote | undefined;
  let next: DailyNote | undefined;
  for (const note of notes) {
    if (note.date < day && (!previous || note.date > previous.date)) {
      previous = note;
    }
    if (note.date > day && (!next || note.date < next.date)) next = note;
  }
  return { previous, next };
}

/** The tasks a daily note lists. */
export interface DayTasks {
  /** Open tasks due before `today`; only on today's note. */
  overdue: Task[];
  /** Open tasks due that day. */
  due: Task[];
  /** Tasks finished that day, in the user's time zone. */
  done: Task[];
}

/**
 * The tasks for `day`'s note. Overdue tasks show on today's note only, since
 * an older note can't tell what was late back then.
 */
export function dayTasks(
  tasks: readonly Task[],
  day: string,
  today: string,
): DayTasks {
  const open = tasks.filter((task) => task.status !== 'done');
  return {
    overdue:
      day === today
        ? open
            .filter((task) => task.dueDate !== null && task.dueDate < day)
            .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
        : [],
    due: open.filter((task) => task.dueDate === day),
    done: tasks
      .filter(
        (task) =>
          task.status === 'done' &&
          task.doneAt !== null &&
          localDay(new Date(task.doneAt)) === day,
      )
      .sort((a, b) => a.doneAt!.localeCompare(b.doneAt!)),
  };
}

export interface DailyPanelOptions {
  root: HTMLElement;
  openTask(id: string): void;
  /** Opens the note for a day. */
  goTo(note: DailyNote): void;
  /** Opens today's note, making it if needed. */
  openToday(): void;
  /** Opens the task view, where the first task is added. */
  openTasks(): void;
}

export interface DailyPanel {
  /**
   * Shows the bar and task lists for `day`'s note. `tasksReady` is false
   * until tasks have loaded, so the lists don't claim there are none.
   */
  show(state: {
    day: string;
    today: string;
    notes: readonly DailyNote[];
    tasks: readonly Task[];
    tasksReady: boolean;
  }): void;
  hide(): void;
}

/**
 * The part of a daily note that isn't the page itself: buttons to the
 * previous and next notes, and the day's tasks. The lists follow the tasks
 * as they change; they are not stored in the page.
 */
export function createDailyPanel({
  root,
  openTask,
  goTo,
  openToday,
  openTasks,
}: DailyPanelOptions): DailyPanel {
  const nav = document.createElement('div');
  nav.className = 'daily-nav';
  const previous = navButton('Previous', 'previous', '‹ ', '');
  const today = navButton('Today', 'today');
  const next = navButton('Next', 'next', '', ' ›');
  nav.append(previous, today, next);
  const lists = document.createElement('div');
  lists.className = 'daily-tasks';
  root.replaceChildren(nav, lists);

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
  today.addEventListener('click', openToday);

  function navButton(
    text: string,
    name: string,
    before = '',
    after = '',
  ): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `daily-${name}`;
    // Arrows are decoration; screen readers hear only the word.
    const arrow = (glyph: string) => {
      const span = document.createElement('span');
      span.setAttribute('aria-hidden', 'true');
      span.textContent = glyph;
      return span;
    };
    if (before) button.append(arrow(before));
    button.append(text);
    if (after) button.append(arrow(after));
    return button;
  }

  /** What the lists show, to skip redraws that would change nothing. */
  let drawn: string | undefined;
  /** A redraw waiting for the pointer to come up, so a click isn't lost. */
  let held: (() => void) | undefined;
  let pointerDown = false;
  lists.addEventListener('pointerdown', () => (pointerDown = true));
  const release = () => {
    if (!pointerDown) return;
    pointerDown = false;
    // After the click that this pointer-up ends has been handled.
    setTimeout(() => {
      const redraw = held;
      held = undefined;
      redraw?.();
    });
  };
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);

  function draw(key: string, build: () => HTMLElement[]): void {
    if (key === drawn) return;
    if (pointerDown) {
      held = () => draw(key, build);
      return;
    }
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

  function section(
    heading: string,
    tasks: readonly Task[],
    empty: string | undefined,
    kind: string,
  ): HTMLElement | undefined {
    if (tasks.length === 0 && empty === undefined) return undefined;
    const element = document.createElement('section');
    element.className = `daily-${kind}`;
    const id = `daily-${kind}-heading`;
    element.setAttribute('aria-labelledby', id);
    const title = document.createElement('h2');
    title.id = id;
    title.textContent = heading;
    element.append(title);
    if (tasks.length === 0) {
      const none = document.createElement('p');
      none.className = 'daily-empty';
      none.textContent = empty!;
      element.append(none);
      return element;
    }
    const list = document.createElement('ul');
    for (const task of tasks) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.taskId = task.id;
      const key = document.createElement('span');
      key.className = 'task-key';
      key.textContent = task.key;
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = task.title || 'Untitled';
      button.append(key, ' ', label);
      if (kind === 'overdue' && task.dueDate) {
        const when = document.createElement('span');
        when.className = 'daily-when';
        when.textContent = `due ${task.dueDate}`;
        button.append(' ', when);
      }
      button.addEventListener('click', () => openTask(task.id));
      item.append(button);
      list.append(item);
    }
    element.append(list);
    return element;
  }

  /** One empty state instead of empty lists, on a day without tasks. */
  function nothingThisDay(isToday: boolean): HTMLElement {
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

  return {
    show({ day, today: todayDay, notes, tasks, tasksReady }) {
      targets = neighbours(notes, day);
      previous.disabled = !targets.previous;
      next.disabled = !targets.next;
      previous.title = targets.previous
        ? `Note for ${targets.previous.date}`
        : 'No earlier note';
      next.title = targets.next
        ? `Note for ${targets.next.date}`
        : 'No later note';
      const isToday = day === todayDay;
      if (!tasksReady) {
        draw('loading', () => {
          const loading = document.createElement('p');
          loading.className = 'daily-empty';
          loading.textContent = 'Loading tasks…';
          return [loading];
        });
      } else {
        const { overdue, due, done } = dayTasks(tasks, day, todayDay);
        const key = JSON.stringify([
          isToday,
          ...[due, overdue, done].map((list) =>
            list.map((t) => [t.id, t.key, t.title, t.dueDate]),
          ),
        ]);
        const none = [due, overdue, done].every((list) => list.length === 0);
        draw(key, () =>
          none
            ? [nothingThisDay(isToday)]
            : [
                section(
                  isToday ? 'Due today' : 'Due',
                  due,
                  isToday ? 'Nothing due today.' : 'Nothing was due.',
                  'due',
                ),
                section('Overdue', overdue, undefined, 'overdue'),
                section(
                  isToday ? 'Done today' : 'Done',
                  done,
                  undefined,
                  'done',
                ),
              ].filter((element) => element !== undefined),
        );
      }
      root.hidden = false;
    },
    hide() {
      root.hidden = true;
      targets = { previous: undefined, next: undefined };
    },
  };
}

/**
 * Where typing should start in a new note: the first empty line, such as the
 * template's first empty bullet, or the end when there is none.
 */
export function firstEmptyLine(doc: {
  descendants(
    f: (
      node: { isTextblock: boolean; content: { size: number } },
      pos: number,
    ) => boolean | void,
  ): void;
}): number | 'end' {
  let found: number | undefined;
  doc.descendants((node, pos) => {
    if (found !== undefined) return false;
    if (node.isTextblock && node.content.size === 0) {
      found = pos + 1;
      return false;
    }
    return true;
  });
  return found ?? 'end';
}
