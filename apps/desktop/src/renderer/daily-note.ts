import type { DailyNote, Task } from '@ariadne/contracts';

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
