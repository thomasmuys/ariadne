import type { TaskStatus } from '@ariadne/contracts';
import { el } from './dom.ts';
import { isFiltered } from './tasks/task-fields.ts';
import { STATUS_LABELS } from './tasks/task-moves.ts';
import type { TasksContext } from './tasks/tasks-context.ts';
import { createTaskWordChips } from './task-words/task-word-chips.ts';

export interface NewTaskBox {
  /** The field and its task word chips under it. */
  readonly element: HTMLElement;
  readonly input: HTMLInputElement;
  /**
   * Moves the focus to the field to add tasks with `status` (a group's +),
   * until the field is left empty.
   */
  startIn(status: TaskStatus): void;
}

const PLACEHOLDER = 'Add a task and press Enter';

/**
 * The Tasks view's field that adds a task when Enter is pressed, to the
 * project shown unless its words name another (task words, shown as chips
 * under it). It stays in view even when the filters would hide it, and a
 * failed add gives the text back. A group's + makes it add to that status.
 */
export function createNewTaskBox(context: TasksContext): NewTaskBox {
  const input = el('input', {
    className: 'new-task field',
    placeholder: PLACEHOLDER,
  });
  /** The status new tasks get, from a group's +; To do when unset. */
  let status: TaskStatus | undefined;
  const setStatus = (to: TaskStatus | undefined) => {
    status = to;
    input.placeholder = to
      ? `Add a task to ${STATUS_LABELS[to]} and press Enter`
      : PLACEHOLDER;
    input.setAttribute(
      'aria-label',
      to ? `New task in ${STATUS_LABELS[to]}` : 'New task',
    );
  };
  // Left empty, the field goes back to adding to To do.
  input.addEventListener('blur', () => {
    if (!input.value) setStatus(undefined);
  });
  input.setAttribute('aria-label', 'New task');
  input.maxLength = 500;
  const chips = createTaskWordChips({
    input,
    projects: () => context.projects(),
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const typed = input.value;
    const { title, fields } = chips.read();
    if (!title) return;
    event.preventDefault();
    input.value = '';
    // Keep the chips taken off until the add is done: a failed one gives
    // the text back, to be read the same way.
    chips.update();
    const projectId = fields.projectId ?? context.project;
    context.run(
      context.api
        .call('tasks.create', {
          title,
          ...fields,
          ...(status === undefined ? {} : { status }),
          ...(projectId === undefined ? {} : { projectId }),
        })
        .then(
          (task) => {
            context.changes.drop();
            context.tasks = [
              ...context.tasks.filter((t) => t.id !== task.id),
              task,
            ];
            if (!input.value) chips.reset();
            if (isFiltered(context.filters)) context.pinned.add(task.id);
            if (
              context.project !== undefined &&
              projectId !== context.project
            ) {
              context.announce(`${task.key} added to another project.`);
            }
            context.render();
          },
          (error: unknown) => {
            // Give the text back, so nothing typed is lost.
            if (!input.value) {
              input.value = typed;
              chips.update();
            }
            throw error;
          },
        ),
    );
  });
  return {
    element: el('div', { className: 'new-task-box' }, input, chips.element),
    input,
    startIn(to) {
      setStatus(to);
      input.focus();
    },
  };
}
