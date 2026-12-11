import type { Task, TaskStatus } from '@ariadne/contracts';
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
   * Moves the focus to the field to add tasks to a group (its +): with
   * `status`, or into `target`, until the field is left empty.
   */
  startIn(target: TaskStatus | NewTaskTarget): void;
}

/** A group of the list that new tasks go to (#820). */
export interface NewTaskTarget {
  /** The group's name, as the field's placeholder says it. */
  name: string;
  /** The status new tasks get; To do when left out. */
  status?: TaskStatus;
  /** Puts a task just made into the group, such as by setting a label. */
  place?(task: Task): void;
}

const PLACEHOLDER = 'Add a task and press Enter';

/**
 * The Tasks view's field that adds a task when Enter is pressed, to the
 * project shown unless its words name another (task words, shown as chips
 * under it). It stays in view even when the filters would hide it, and a
 * failed add gives the text back. A group's + makes it add to that group.
 */
export function createNewTaskBox(context: TasksContext): NewTaskBox {
  const input = el('input', {
    className: 'new-task field',
    placeholder: PLACEHOLDER,
  });
  /** The group new tasks go to, from its +; To do when unset. */
  let target: NewTaskTarget | undefined;
  const setTarget = (to: NewTaskTarget | undefined) => {
    target = to;
    input.placeholder = to
      ? `Add a task to ${to.name} and press Enter`
      : PLACEHOLDER;
    input.setAttribute(
      'aria-label',
      to ? `New task in ${to.name}` : 'New task',
    );
  };
  // Left empty, the field goes back to adding to To do.
  input.addEventListener('blur', () => {
    if (!input.value) setTarget(undefined);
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
    const { status, place } = target ?? {};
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
            place?.(task);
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
      setTarget(
        typeof to === 'string' ? { name: STATUS_LABELS[to], status: to } : to,
      );
      input.focus();
    },
  };
}
