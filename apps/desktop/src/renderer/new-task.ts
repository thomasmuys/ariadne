import { isFiltered } from './task-fields.ts';
import type { TasksContext } from './tasks-context.ts';

/**
 * Adds a task with the title typed in `add` when Enter is pressed, to the
 * project shown. It stays in view even when the filters would hide it, and
 * a failed add gives the text back.
 */
export function addOnEnter(add: HTMLInputElement, context: TasksContext): void {
  add.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const title = add.value.trim();
    if (!title) return;
    event.preventDefault();
    add.value = '';
    context.run(
      context.api
        .call('tasks.create', {
          title,
          ...(context.project === undefined
            ? {}
            : { projectId: context.project }),
        })
        .then(
          (task) => {
            context.changes += 1;
            context.tasks = [
              ...context.tasks.filter((t) => t.id !== task.id),
              task,
            ];
            if (isFiltered(context.filters)) context.pinned.add(task.id);
            context.render();
          },
          (error: unknown) => {
            // Give the text back, so nothing typed is lost.
            if (!add.value) add.value = title;
            throw error;
          },
        ),
    );
  });
}
