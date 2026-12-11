import { plannedOn, type BulkTaskChange, type Task } from '@ariadne/contracts';
import { button } from '../dom.ts';
import { didAction } from '../tips/actions.ts';
import { findTask, type TasksContext } from '../tasks-context.ts';

/**
 * The change Ctrl+T makes to `tasks`: out of Today when all of them are in
 * it for today, else into it (ones from yesterday are kept for today).
 */
export function todayChange(
  tasks: readonly Task[],
  today: string,
): Extract<BulkTaskChange, { field: 'today' }> {
  const on = !tasks.every((task) => plannedOn(task, today));
  return { field: 'today', on, day: today };
}

/** What a change to one task's place in Today did, in words. */
const toggledWords = (task: Task, on: boolean) =>
  on ? `${task.key} added to Today.` : `${task.key} removed from Today.`;

/** Adds one task to Today, or takes it out, and says so. */
export async function toggleToday(
  context: TasksContext,
  task: Task,
): Promise<void> {
  const change = todayChange([task], context.today());
  context.changes.drop();
  const { changed } = await context.api.call('tasks.changeMany', {
    ids: [task.id],
    change,
  });
  context.merge(changed);
  context.announce(toggledWords(task, change.on));
}

export interface TodayKeyOptions {
  /** Makes `change` to the selected tasks; false when none are selected. */
  changeSelected(change: BulkTaskChange): boolean;
}

/**
 * Ctrl+T (Cmd+T on macOS) in the task view: the selected tasks, else the
 * task whose row or card has focus, else the open task, go into Today, or
 * out of it when they are all there already. Returns the same toggle, for
 * the palette's command.
 */
export function followTodayKey(
  context: TasksContext,
  options: TodayKeyOptions,
): () => void {
  function toggle(): void {
    const selected = [...context.selected].flatMap(
      (id) => findTask(context.tasks, id) ?? [],
    );
    if (
      selected.length > 0 &&
      options.changeSelected(todayChange(selected, context.today()))
    )
      return;
    const row = document.activeElement?.closest<HTMLElement>('[data-id]');
    const id =
      row && context.root.contains(row) ? row.dataset.id : context.openId;
    const task = findTask(context.tasks, id);
    if (task) context.run(toggleToday(context, task));
    else context.announce('Open or select a task to add it to Today.');
  }
  document.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 't' || event.altKey || event.shiftKey)
      return;
    if (!(event.ctrlKey || event.metaKey) || !context.root.isConnected) return;
    if (context.root.hidden || !context.root.contains(document.activeElement))
      return;
    event.preventDefault();
    didAction('today-key-used');
    toggle();
  });
  return toggle;
}

/** Ctrl+T as a command: `ready` while there are tasks for it to act on. */
export interface TodayKey {
  toggle(): void;
  ready(): boolean;
}

/** The open task's Today button, pressed while it is chosen for today. */
export function createTodayButton(context: TasksContext): {
  readonly element: HTMLButtonElement;
  draw(task: Task): void;
} {
  const element = button(
    'Today',
    () => {
      const task = findTask(context.tasks, context.openId);
      if (!task) return;
      didAction('today-button-used');
      context.run(toggleToday(context, task));
    },
    { className: 'quiet small task-today-toggle' },
  );
  element.setAttribute('aria-keyshortcuts', 'Control+T');
  element.setAttribute('aria-pressed', 'false');
  return {
    element,
    draw(task) {
      const on = plannedOn(task, context.today());
      element.setAttribute('aria-pressed', String(on));
      element.title = on
        ? 'Remove from Today (Ctrl+T)'
        : 'Add to Today, your plan for the day (Ctrl+T)';
    },
  };
}
