import {
  TASK_STATUSES,
  type HostEvent,
  type Task,
  type TaskStatus,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
};

/** Tasks per status, each in position order. */
export function groupByStatus(
  tasks: readonly Task[],
): Record<TaskStatus, Task[]> {
  const columns: Record<TaskStatus, Task[]> = { todo: [], doing: [], done: [] };
  for (const task of tasks) columns[task.status].push(task);
  for (const status of TASK_STATUSES) {
    columns[status].sort((a, b) => a.position - b.position);
  }
  return columns;
}

export interface TasksViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  onError: (error: unknown) => void;
}

export interface TasksView {
  /** Loads the tasks and shows the view. */
  show(): Promise<void>;
  hide(): void;
  readonly visible: boolean;
  /** Fetches the tasks again, for example after a reconnect. */
  refresh(): Promise<void>;
}

/**
 * The task list: one section per status, a field to add tasks, and per task
 * a checkbox to finish or reopen it, its title (edited in place), a status
 * menu and a delete button that asks twice.
 */
export function createTasksView({
  root,
  api,
  onError,
}: TasksViewOptions): TasksView {
  let tasks: Task[] = [];
  /** Titles typed but not stored yet, by task id; kept over refreshed ones. */
  const typing = new Map<string, string>();
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counts lists asked for, so an older answer never replaces a newer one. */
  let requested = 0;
  /** Counts changes this view made, to spot lists fetched before one landed. */
  let changes = 0;

  const heading = document.createElement('h1');
  heading.textContent = 'Tasks';
  const add = document.createElement('input');
  add.className = 'new-task';
  add.placeholder = 'Add a task and press Enter';
  add.setAttribute('aria-label', 'New task');
  add.maxLength = 500;
  const sections = document.createElement('div');
  sections.className = 'task-sections';
  root.replaceChildren(heading, add, sections);

  const run = (work: Promise<unknown>) => void work.catch(onError);

  add.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const title = add.value.trim();
    if (!title) return;
    event.preventDefault();
    add.value = '';
    run(
      api.call('tasks.create', { title }).then((task) => {
        changes += 1;
        tasks = [...tasks.filter((t) => t.id !== task.id), task];
        render();
      }),
    );
  });

  async function refresh(): Promise<void> {
    const ticket = ++requested;
    let listed: Task[];
    let before: number;
    do {
      before = changes;
      listed = await api.call('tasks.list');
      // A change of ours landed while the list was on its way: it may be stale.
    } while (before !== changes && ticket === requested);
    if (ticket !== requested) return;
    tasks = listed;
    for (const id of typing.keys()) {
      if (!tasks.some((task) => task.id === id)) typing.delete(id);
    }
    render();
  }

  api.onHostEvent((event: HostEvent) => {
    if (event.event !== 'tasks.changed') return;
    // A burst of changes needs only one list.
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => run(refresh()), 100);
  });

  /** Applies tasks the host returned after a change. */
  function merge(changed: readonly Task[]): void {
    changes += 1;
    const byId = new Map(changed.map((task) => [task.id, task]));
    tasks = tasks.map((task) => byId.get(task.id) ?? task);
    render();
  }

  function move(task: Task, status: TaskStatus): void {
    if (task.status === status) return;
    const index = tasks.filter((t) => t.status === status).length;
    run(api.call('tasks.move', { id: task.id, status, index }).then(merge));
  }

  /** Stores the title typed for `id`, if it differs from the stored one. */
  function commitTitle(id: string): void {
    const title = typing.get(id);
    const task = tasks.find((t) => t.id === id);
    if (title === undefined || !task) return;
    if (title === task.title) {
      typing.delete(id);
      return;
    }
    run(
      api.call('tasks.rename', { id, title }).then((renamed) => {
        if (typing.get(id) === title) typing.delete(id);
        merge([renamed]);
      }),
    );
  }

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
    run(
      api.call('tasks.delete', { id: task.id }).then(() => {
        changes += 1;
        typing.delete(task.id);
        // Keep keyboard users in place: the next row, else the one before.
        const column = groupByStatus(tasks)[task.status];
        const at = column.findIndex((t) => t.id === task.id);
        const neighbour = column[at + 1] ?? column[at - 1];
        tasks = tasks.filter((t) => t.id !== task.id);
        render();
        const target = neighbour
          ? root.querySelector<HTMLElement>(
              `[data-focus-key="${CSS.escape(`${neighbour.id}:title`)}"]`,
            )
          : add;
        target?.focus();
      }),
    );
  }

  function render(): void {
    // Keep the caret where it was if the user is typing in a row.
    const active = document.activeElement as HTMLElement | null;
    const focus = root.contains(active) ? active?.dataset.focusKey : undefined;
    const selection =
      active instanceof HTMLInputElement
        ? [active.selectionStart, active.selectionEnd]
        : undefined;

    const columns = groupByStatus(tasks);
    sections.replaceChildren(
      ...TASK_STATUSES.map((status) => {
        const section = document.createElement('section');
        section.className = 'task-status';
        section.dataset.status = status;
        const title = document.createElement('h2');
        title.id = `tasks-${status}`;
        title.textContent = `${STATUS_LABELS[status]} (${columns[status].length})`;
        const list = document.createElement('ul');
        list.setAttribute('aria-labelledby', title.id);
        list.append(...columns[status].map(row));
        section.append(title, list);
        return section;
      }),
    );

    if (focus) {
      const target = root.querySelector<HTMLElement>(
        `[data-focus-key="${CSS.escape(focus)}"]`,
      );
      target?.focus();
      if (target instanceof HTMLInputElement && selection) {
        target.setSelectionRange(selection[0] ?? null, selection[1] ?? null);
      }
    }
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
      move(task, done.checked ? 'done' : 'todo'),
    );

    const key = document.createElement('span');
    key.className = 'task-key';
    key.textContent = task.key;

    const title = document.createElement('input');
    title.className = 'task-title';
    title.value = typing.get(task.id) ?? task.title;
    title.placeholder = 'Untitled';
    title.maxLength = 500;
    title.dataset.focusKey = `${task.id}:title`;
    title.setAttribute('aria-label', `${task.key} title`);
    title.addEventListener('input', () => typing.set(task.id, title.value));
    // Commit on blur, not change: a row redrawn while typing gets a new
    // input whose value was set in code, so change would never fire.
    title.addEventListener('blur', () => {
      if (!title.isConnected) return;
      typing.set(task.id, title.value);
      commitTitle(task.id);
    });
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) title.blur();
      if (event.key === 'Escape') {
        typing.delete(task.id);
        title.value = task.title;
        title.blur();
      }
    });

    const status = document.createElement('select');
    status.dataset.focusKey = `${task.id}:status`;
    status.setAttribute('aria-label', `${task.key} status`);
    for (const value of TASK_STATUSES) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = STATUS_LABELS[value];
      option.selected = value === task.status;
      status.append(option);
    }
    status.addEventListener('change', () =>
      move(task, status.value as TaskStatus),
    );

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon';
    del.textContent = '×';
    del.dataset.focusKey = `${task.id}:delete`;
    del.setAttribute('aria-label', `Delete ${task.key}`);
    del.addEventListener('click', () => remove(del, task));

    item.append(done, key, title, status, del);
    return item;
  }

  return {
    async show() {
      root.hidden = false;
      await refresh();
      add.focus();
    },
    hide() {
      root.hidden = true;
    },
    get visible() {
      return !root.hidden;
    },
    refresh,
  };
}
