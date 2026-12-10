import { createEmptyState } from './empty-state.ts';
import { scoped, type TasksContext } from './tasks-context.ts';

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
): TasksEmpty {
  const empty = createEmptyState({
    text: 'No tasks yet. Type one in the field above and press Enter, or type /task on a page.',
  });
  return {
    element: empty.element,
    render() {
      // Tasks the filters hide still count: the filters say so themselves.
      const none = scoped(context).length === 0;
      empty.show(none);
      if (none) for (const layout of layouts) layout.hidden = true;
    },
  };
}
