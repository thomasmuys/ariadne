import type { Task } from '@ariadne/contracts';
import { listOrder } from '../task-groups.ts';
import type { TasksContext } from '../tasks-context.ts';
import { setIcon } from '../../icons.ts';

/**
 * A row's trash icon (`button`): the first press asks "Delete?", a second within
 * three seconds moves the task and its subtasks to the trash, with an Undo,
 * and puts the keyboard on the next row shown, else the one before, else
 * `add`.
 */
export function createRowDelete({
  context,
  forget,
  add,
}: {
  context: TasksContext;
  /** Drops what the view keeps of a deleted task's description. */
  forget(id: string): void;
  add: HTMLElement;
}): (button: HTMLButtonElement, task: Task) => void {
  return (button, task) => {
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.textContent = 'Delete?';
      button.setAttribute('aria-label', `Press again to delete ${task.key}`);
      button.title = `Press again to delete ${task.key}`;
      setTimeout(() => {
        button.dataset.armed = 'false';
        setIcon(button, 'trash', `Delete ${task.key}`);
      }, 3000);
      return;
    }
    context.run(
      context.api.call('tasks.delete', { id: task.id }).then(({ deleted }) => {
        context.changes.drop();
        for (const id of deleted) {
          context.typing.delete(id);
          forget(id);
        }
        context.tasksChanged();
        // Keep keyboard users in place: the next row, else the one before.
        const order = listOrder(context);
        const at = order.indexOf(task.id);
        const neighbour = [
          ...order.slice(at + 1),
          ...order.slice(0, at).reverse(),
        ].find((id) => !deleted.includes(id));
        // Its subtasks went to the trash with it.
        context.tasks = context.tasks.filter((t) => !deleted.includes(t.id));
        context.render();
        context.deleted(
          deleted.length > 1
            ? `Moved ${task.key} and its subtasks to the trash.`
            : `Moved ${task.key} to the trash.`,
          [task.id],
        );
        // On its key, not its title, so Ctrl+Z reaches the Undo.
        if (neighbour) context.focusKey(`${neighbour}:open`);
        else add.focus();
      }),
    );
  };
}
