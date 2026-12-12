import { createEmptyState } from '../../empty-state.ts';
import { scoped, type TasksContext } from '../tasks-context.ts';

export interface TasksEmpty {
  readonly element: HTMLElement;
  /** Shows the empty state in place of `layouts` while there is no task. */
  render(): void;
}

/**
 * What the task view shows before the first task, whatever the layout:
 * one sentence instead of empty status sections or columns. The add field
 * above it is the action, and it has focus when the view opens.
 */
export function createTasksEmpty(
  context: TasksContext,
  layouts: readonly HTMLElement[],
  add: HTMLElement,
): TasksEmpty {
  const sentence = (where: string) =>
    `No tasks ${where}yet. Type one in the field above and press Enter, or type /task on a page.`;
  const empty = createEmptyState({ text: sentence(''), hidden: true });
  return {
    element: empty.element,
    render() {
      // Before the first list arrives, no tasks means not known yet. Tasks
      // the filters hide still count: the filters say so themselves.
      const none = context.tasksLoaded && scoped(context).length === 0;
      empty.show(none);
      empty.say(
        sentence(context.project === undefined ? '' : 'in this project '),
      );
      if (!none) return;
      const active = document.activeElement;
      for (const layout of layouts) layout.hidden = true;
      // The last row went: keep the keyboard in the view.
      if (layouts.some((layout) => layout.contains(active))) add.focus();
    },
  };
}
