import { TASK_STATUSES, type Task, type TaskStatus } from '@ariadne/contracts';
import type { TaskControls } from './task-controls.ts';
import { carryTask } from './today/today-row.ts';
import { groupByStatus } from './task-moves.ts';
import { markSelected } from './task-selection/task-selection.ts';
import {
  laneFor,
  openKeyButton,
  scoped,
  shownColumns,
  statusTitle,
  type TasksContext,
} from './tasks-context.ts';
import {
  createVirtualList,
  markPosition,
  type VirtualList,
} from './virtual-list/virtual-list.ts';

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
  /** Draws a task's row and scrolls to it; false if the list doesn't show it. */
  reveal(id: string): boolean;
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
      context.api.call('tasks.delete', { id: task.id }).then(({ deleted }) => {
        context.changes.drop();
        for (const id of deleted) {
          context.typing.delete(id);
          forget(id);
        }
        context.tasksChanged();
        // Keep keyboard users in place: the next row, else the one before.
        const column = shownColumns(context, laneFor(context, task))[
          task.status
        ];
        const at = column.findIndex((t) => t.id === task.id);
        const neighbour = column[at + 1] ?? column[at - 1];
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
        if (neighbour) context.focusKey(`${neighbour.id}:open`);
        else add.focus();
      }),
    );
  }

  interface Section {
    element: HTMLElement;
    title: HTMLElement;
    rows: VirtualList<Task>;
  }

  /** How many tasks each status lists, drawn or not. */
  const sizes = new Map<TaskStatus, number>();

  /** A status's heading and rows; long lists draw only the rows in view. */
  function section(status: TaskStatus): Section {
    const element = document.createElement('section');
    element.className = 'task-status';
    element.dataset.status = status;
    const title = document.createElement('h2');
    title.id = `tasks-${status}`;
    const list = document.createElement('ul');
    list.setAttribute('aria-labelledby', title.id);
    element.append(title, list);
    const rows = createVirtualList<Task>({
      container: list,
      key: (task) => task.id,
      // Only some rows are drawn: each tells its place in the whole list.
      render: (task, index) => {
        return markPosition(row(task), index, sizes.get(status) ?? 0);
      },
      spacer: () => document.createElement('li'),
      // A one-line row of `.task` in tasks.css, as drawn.
      rowHeight: 38,
    });
    return { element, title, rows };
  }

  const bySection = new Map(
    TASK_STATUSES.map((status) => [status, section(status)]),
  );
  sections.append(...[...bySection.values()].map((s) => s.element));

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
    // The key drags the task, to Today in the sidebar; the title stays selectable.
    key.draggable = true;
    key.addEventListener('dragstart', (event) => carryTask(event, task));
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
    markSelected(context, item, key);
    return item;
  }

  return {
    element: sections,
    render() {
      sections.hidden = context.layout !== 'list';
      if (context.layout !== 'list') {
        for (const { rows } of bySection.values()) rows.setItems([]);
        return;
      }
      const all = groupByStatus(scoped(context));
      const columns = shownColumns(context);
      for (const [status, { title, rows }] of bySection) {
        const shown = columns[status];
        title.textContent = statusTitle(
          context,
          status,
          shown.length,
          all[status].length,
        );
        sizes.set(status, shown.length);
        rows.setItems(shown);
      }
    },
    reveal(id) {
      if (sections.hidden) return false;
      return [...bySection.values()].some(
        ({ rows }) => rows.reveal(id) !== undefined,
      );
    },
  };
}
