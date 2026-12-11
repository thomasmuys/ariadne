import type { Task } from '@ariadne/contracts';
import type { SuggestMenu, SuggestQuery } from '@ariadne/editor';
import { createChoiceMenu } from '../../suggest-menu.ts';

/** Most tasks the menu lists. */
const MAX_CHOICES = 8;

/**
 * Tasks that match what was typed after `/task`: the task with that exact
 * key (`T-1` never finds `T-12`), then titles that start with it, then a
 * word that does, then any match. Open tasks come before done ones, recently
 * changed first. With nothing typed, the most recently changed open tasks.
 */
export function matchTasks(tasks: readonly Task[], query: string): Task[] {
  const wanted = query.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  const key = /^t-0*(\d+)$/.exec(wanted);
  const handle = key ? `T-${Number(key[1])}` : undefined;
  const rank = (task: Task): number => {
    if (!wanted) return 0;
    if (task.key === handle) return 0;
    const lower = (task.title || 'Untitled').toLocaleLowerCase();
    if (lower.startsWith(wanted)) return 1;
    const at = lower.indexOf(wanted);
    if (at === -1) return -1;
    return /[\p{L}\p{N}]/u.test(lower[at - 1]!) ? 3 : 2;
  };
  return tasks
    .map((task) => ({ task, rank: rank(task) }))
    .filter(({ rank }) => rank >= 0)
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(a.task.status === 'done') - Number(b.task.status === 'done') ||
        b.task.updatedAt.localeCompare(a.task.updatedAt),
    )
    .slice(0, MAX_CHOICES)
    .map(({ task }) => task);
}

/** One row in the menu: a task to mention, or a new task to create. */
export type TaskChoice =
  { kind: 'task'; task: Task } | { kind: 'create'; title: string };

/** The rows for a query: matching tasks, then "New task" for new text. */
export function taskChoices(
  tasks: readonly Task[],
  query: string,
): TaskChoice[] {
  const choices: TaskChoice[] = matchTasks(tasks, query).map((task) => ({
    kind: 'task',
    task,
  }));
  const title = query.replace(/\s+/g, ' ').trim().slice(0, 500);
  const exact = tasks.some(
    (task) => task.title.toLocaleLowerCase() === title.toLocaleLowerCase(),
  );
  if (title && !exact && !/^t-\d+$/i.test(title)) {
    choices.push({ kind: 'create', title });
  }
  return choices;
}

export interface TaskMenuOptions {
  root: HTMLElement;
  /** Every task, as last loaded. */
  tasks: () => readonly Task[];
  /** Puts a chip for the chosen task where `/task query` was typed. */
  choose: (choice: TaskChoice, query: SuggestQuery) => void;
}

const DONE = ' · Done';

/** The list of tasks that opens under `/task` in the editor. */
export function createTaskMenu(
  options: TaskMenuOptions,
): SuggestMenu & { hide(): void } {
  return createChoiceMenu<TaskChoice>({
    root: options.root,
    label: 'Mention a task',
    choices: (query) => taskChoices(options.tasks(), query),
    row: (choice) =>
      choice.kind === 'task'
        ? {
            text: `${choice.task.key} ${choice.task.title || 'Untitled'}${
              choice.task.status === 'done' ? DONE : ''
            }`,
          }
        : { text: `New task “${choice.title}”`, className: 'create' },
    emptyText: 'No tasks yet. Type a title to create one.',
    choose: options.choose,
  });
}
