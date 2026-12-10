import type { Task } from '@ariadne/contracts';
import { el, option } from '../dom.ts';
import type { TasksContext } from '../tasks-context.ts';
import { sprintChoices } from './sprint-text.ts';

/**
 * The sprint a task is in, or the backlog. Picking one pulls the task in;
 * the host brings its open subtasks along.
 */
export function sprintSelect(
  context: TasksContext,
  task: Task,
): HTMLSelectElement {
  const select = el('select', { className: 'task-sprint-select' });
  select.dataset.focusKey = 'detail:sprint';
  select.setAttribute('aria-label', `${task.key} sprint`);
  select.replaceChildren(
    ...sprintChoices(context.sprints, task).map(({ value, text, disabled }) => {
      const choice = option(text, value);
      choice.disabled = disabled;
      return choice;
    }),
  );
  select.value = task.sprintId ?? '';
  select.addEventListener('change', () =>
    context.setFields(task, { sprintId: select.value || null }),
  );
  return select;
}
