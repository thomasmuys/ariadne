import { TASK_STATUSES, type Task, type TaskStatus } from '@ariadne/contracts';
import type { TaskControls } from './task-controls.ts';
import { groupByStatus } from './task-moves.ts';
import {
  laneFor,
  openKeyButton,
  scoped,
  shownColumns,
  statusTitle,
  type TasksContext,
} from './tasks-context.ts';

export interface TasksListOptions {
  context: TasksContext;
  controls: TaskControls;
  /** Drops what the view keeps of a deleted task's description. */
  forget(id: string): void;
  /** The field that adds tasks; focus goes there when no row is left. */
  add: HTMLElement;
}

export interface TasksList {
  readonly element: HTMLElement;
  /** Draws a section per status, or nothing when another layout shows. */
  render(): void;
}

/**
 * The tasks as a list: one section per status and per task a checkbox to
 * finish or reopen it, its title (edited in place), its fields, a status
 * menu and a delete button that asks twice.
 */
export function createTasksList({
  context,
  controls,
  forget,
  add,
}: TasksListOptions): TasksList {
  const { root } = context;
  const sections = document.createElement('div');
  sections.className = 'task-sections';

  function remove(button: HTMLButtonElement, task: Task): void {
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.textContent = 'Delete?';
      button.setAttribute('aria-label', `Press again to delete ${task.key}`);
      setTimeout(() => {
        button.dataset.armed = 'false';
        button.textContent = '×';
        button.setAttribute('aria-label', `Delete ${task.key}`);
      }, 3000);
      return;
    }
    context.run(
      context.api.call('tasks.delete', { id: task.id }).then(() => {
        context.changes += 1;
        context.typing.delete(task.id);
        forget(task.id);
        context.tasksChanged();
        // Keep keyboard users in place: the next row, else the one before.
        const column = shownColumns(context, laneFor(context, task))[
          task.status
        ];
        const at = column.findIndex((t) => t.id === task.id);
        const neighbour = column[at + 1] ?? column[at - 1];
        // Its tasks move to the top, as the host does.
        context.tasks = context.tasks
          .filter((t) => t.id !== task.id)
          .map((t) => (t.parentId === task.id ? { ...t, parentId: null } : t));
        context.render();
        const target = neighbour
          ? root.querySelector<HTMLElement>(
              `[data-focus-key="${CSS.escape(`${neighbour.id}:title`)}"]`,
            )
          : add;
        target?.focus();
      }),
    );
  }

  function section(
    status: TaskStatus,
    rows: Task[],
    total: number,
  ): HTMLElement {
    const section = document.createElement('section');
    section.className = 'task-status';
    section.dataset.status = status;
    const title = document.createElement('h2');
    title.id = `tasks-${status}`;
    title.textContent = statusTitle(context, status, rows.length, total);
    const list = document.createElement('ul');
    list.setAttribute('aria-labelledby', title.id);
    list.append(...rows.map(row));
    section.append(title, list);
    return section;
  }

  function row(task: Task): HTMLLIElement {
    const item = document.createElement('li');
    item.className = 'task';
    item.dataset.id = task.id;

    const done = document.createElement('input');
    done.type = 'checkbox';
    done.checked = task.status === 'done';
    done.dataset.focusKey = `${task.id}:done`;
    done.setAttribute(
      'aria-label',
      task.status === 'done' ? `Reopen ${task.key}` : `Finish ${task.key}`,
    );
    done.addEventListener('change', () =>
      context.move(task.id, done.checked ? 'done' : 'todo'),
    );

    const key = openKeyButton(context, task);
    const title = controls.titleInput(task);
    const status = controls.rowStatus(task);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon';
    del.textContent = '×';
    del.dataset.focusKey = `${task.id}:delete`;
    del.setAttribute('aria-label', `Delete ${task.key}`);
    del.addEventListener('click', () => remove(del, task));

    const { priority, due, labelButton } = controls.fieldControls(
      task,
      task.id,
    );
    // The title, with the Epic badge, parent and progress under it.
    const main = document.createElement('div');
    main.className = 'task-main';
    main.append(title);
    const marks = controls.treeBadges(task);
    if (marks.length > 0) {
      const tree = document.createElement('div');
      tree.className = 'task-tree';
      tree.append(...marks);
      main.append(tree);
    }
    // The controls wrap as one group under the title in a narrow window.
    const fields = document.createElement('div');
    fields.className = 'task-row-fields';
    fields.append(labelButton, priority, due, status, del);
    item.append(done, key, main, fields);
    return item;
  }

  return {
    element: sections,
    render() {
      sections.hidden = context.layout !== 'list';
      if (context.layout !== 'list') {
        sections.replaceChildren();
        return;
      }
      const all = groupByStatus(scoped(context));
      const columns = shownColumns(context);
      sections.replaceChildren(
        ...TASK_STATUSES.map((s) => section(s, columns[s], all[s].length)),
      );
    },
  };
}
