import { el } from './dom.ts';
import { isFiltered } from './task-fields.ts';
import type { TasksContext } from './tasks-context.ts';
import { createTaskWordChips } from './task-words/task-word-chips.ts';

export interface NewTaskBox {
  /** The field and its task word chips under it. */
  readonly element: HTMLElement;
  readonly input: HTMLInputElement;
}

/**
 * The Tasks view's field that adds a task when Enter is pressed, to the
 * project shown unless its words name another (task words, shown as chips
 * under it). It stays in view even when the filters would hide it, and a
 * failed add gives the text back.
 */
export function createNewTaskBox(context: TasksContext): NewTaskBox {
  const input = el('input', {
    className: 'new-task field',
    placeholder: 'Add a task and press Enter',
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
  };
}
