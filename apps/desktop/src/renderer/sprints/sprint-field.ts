import type { Task } from '@ariadne/contracts';
import { createPicker, type Picker } from '../picker/picker.ts';
import type { TasksContext } from '../tasks/tasks-context.ts';
import { sprintChoices } from './sprint-text.ts';

/**
 * The sprint a task is in, or the backlog. Picking one pulls the task in;
 * the host brings its open subtasks along.
 */
export function sprintPicker(context: TasksContext, task: Task): Picker {
  const select = createPicker({
    className: 'task-sprint-select',
    choices: sprintChoices(context.sprints, task),
    value: task.sprintId ?? '',
  });
  select.dataset.focusKey = 'detail:sprint';
  select.setAttribute('aria-label', `${task.key} sprint`);
  select.addEventListener('change', () =>
    context.setFields(task, { sprintId: select.value || null }),
  );
  return select;
}
