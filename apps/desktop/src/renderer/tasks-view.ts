import {
  localDay,
  type HostEvent,
  type Project,
  type SubtasksOnDone,
  type Task,
  type TaskStatus,
} from '@ariadne/contracts';
import type * as Y from 'yjs';
import type { AriadneBridge } from '../ipc.ts';
import { createLabelPicker } from './label-picker.ts';
import type { StarButton } from './shortcuts.ts';
import { createSubtasksConfirm } from './subtasks-confirm.ts';
import { createTaskControls } from './task-controls.ts';
import type { MountedEditor } from './task-descriptions.ts';
import { createTaskDetail } from './task-detail.ts';
import {
  FILTERS_KEY,
  isFiltered,
  NO_FILTERS,
  parseFilters,
  type TaskFilters,
} from './task-fields.ts';
import { createTaskFilterBar } from './task-filter-bar.ts';
import {
  groupByStatus,
  openInside,
  planMoveWithSubtasks,
} from './task-moves.ts';
import { createTaskTableView } from './task-table-view.ts';
import { createTasksBoard } from './tasks-board.ts';
import {
  LAYOUT_KEY,
  TASK_LAYOUTS,
  type TaskFieldChange,
  type TasksContext,
  type TasksLayout,
} from './tasks-context.ts';
import { createTasksList } from './tasks-list.ts';

const LAYOUT_NAMES: Record<TasksLayout, string> = {
  list: 'List',
  board: 'Board',
  table: 'Table',
};

export interface TasksViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'openExternal'>;
  onError: (error: unknown) => void;
  /** Shows a task's description in an editor inside `element`. */
  mountEditor(element: HTMLElement, doc: Y.Doc, label: string): MountedEditor;
  /** Remembers the layout, the filters and the table's columns. Defaults to `localStorage`. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Stars the open task; shown next to its title. */
  starButton?: StarButton;
  /** Called with the task the detail pane shows, or undefined when it closes. */
  onTaskShown?(id: string | undefined): void;
  /** Called after this view renamed or deleted a task. */
  onTasksChanged?(): void;
  /** Opens a page that mentions the open task. */
  openPage?: (id: string) => void;
  /** Opens the new run form for a task; the open task lists its runs. */
  startRun?: (task: Task) => void;
  /** Opens one of the open task's runs. */
  openRun?: (id: string) => void;
  /** Called with the tasks whenever the view's copy of them changes. */
  onTasks?: (tasks: readonly Task[]) => void;
  /** Today as `YYYY-MM-DD`; for tests. */
  today?: () => string;
  /** The projects a task can be moved to. */
  projects?: () => readonly Project[];
}

export interface TasksView {
  /** Loads the tasks and shows the view, with `taskId` open if given. */
  show(taskId?: string): Promise<void>;
  /** Hides the view and closes the open task, saving its description. */
  hide(): void;
  readonly visible: boolean;
  /** Fetches the tasks again, for example after a reconnect. */
  refresh(): Promise<void>;
  /** Sends pending description edits now. Resolves false if any failed. */
  saveNow(): Promise<boolean>;
  /** After a reconnect, merges in description changes made while away. */
  catchUp(): Promise<void>;
  /**
   * Shows only the tasks of project `id`, and adds new ones to it; undefined
   * shows every task.
   */
  setProject(id: string | undefined): void;
}

/**
 * The tasks, as a list, a board or a table (see `tasks-list.ts`,
 * `tasks-board.ts` and `task-table-view.ts`), with filters shared by all
 * three and one open task at a time (`task-detail.ts`). This module holds
 * them together: it owns the tasks, fetches and moves them, and decides
 * when it is safe to redraw.
 */
export function createTasksView({
  root,
  api,
  onError,
  mountEditor,
  storage = localStorage,
  starButton,
  onTaskShown,
  onTasksChanged,
  openPage = () => {},
  startRun,
  openRun,
  onTasks = () => {},
  today = () => localDay(),
  projects = () => [],
}: TasksViewOptions): TasksView {
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counts lists asked for, so an older answer never replaces a newer one. */
  let requested = 0;
  /** A redraw asked for while held; it waits so nothing moves under the user. */
  let renderLater = false;
  /**
   * A button is pressed and not released yet. A redraw then would replace
   * the element under the pointer and lose the click, for example when
   * leaving a field saves it on the way to opening a card.
   */
  let pressing = false;
  /** Moves sent and not answered yet; only the last answer is applied. */
  let movesInFlight = 0;

  let initialLayout: TasksLayout = 'list';
  try {
    const stored = storage.getItem(LAYOUT_KEY);
    if (stored === 'board' || stored === 'table') initialLayout = stored;
  } catch {
    // Storage unavailable: start on the list.
  }
  let initialFilters: TaskFilters = { ...NO_FILTERS };
  try {
    initialFilters = parseFilters(storage.getItem(FILTERS_KEY));
  } catch {
    // Storage unavailable: show everything.
  }

  const run = (work: Promise<unknown>) => void work.catch(onError);
  const context: TasksContext = {
    root,
    api,
    onError,
    storage,
    today,
    projects,
    tasks: [],
    labels: [],
    labelsLoaded: false,
    tasksLoaded: false,
    project: undefined,
    layout: initialLayout,
    filters: initialFilters,
    openId: undefined,
    changes: 0,
    typing: new Map(),
    pinned: new Set(),
    run,
    announce: (text) => {
      announcer.textContent = text;
    },
    render,
    refresh,
    merge,
    mergeFields,
    move,
    setFields,
    openTask: (id) => detail.open(id),
    tasksChanged: () => onTasksChanged?.(),
    focusKey,
  };

  const picker = createLabelPicker({
    api,
    onError,
    task: (id) => context.tasks.find((t) => t.id === id),
    labels: () => context.labels,
    onTask: (task) => mergeFields(task),
    onLabelsChanged: () => refresh(),
    restoreFocus: (id) =>
      focusKey(`${id === context.openId ? 'detail' : id}:labels`),
  });
  const controls = createTaskControls(context, picker);

  const heading = document.createElement('h1');
  heading.textContent = 'Tasks';
  const layoutSwitch = document.createElement('div');
  layoutSwitch.className = 'task-layouts';
  layoutSwitch.setAttribute('role', 'group');
  layoutSwitch.setAttribute('aria-label', 'Layout');
  const layoutButtons = TASK_LAYOUTS.map((value) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.layout = value;
    button.textContent = LAYOUT_NAMES[value];
    button.addEventListener('click', () => setLayout(value));
    return button;
  });
  layoutSwitch.append(...layoutButtons);
  const top = document.createElement('div');
  top.className = 'task-top';
  top.append(heading, layoutSwitch);
  const add = document.createElement('input');
  add.className = 'new-task';
  add.placeholder = 'Add a task and press Enter';
  add.setAttribute('aria-label', 'New task');
  add.maxLength = 500;
  // Says where a card went after a keyboard move.
  const announcer = document.createElement('div');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  // Asks what happens to open subtasks when their parent moves to Done.
  const confirm = createSubtasksConfirm();

  const table = createTaskTableView(context, controls);
  const filterBar = createTaskFilterBar(context, table.columnsMenu);
  const list = createTasksList({
    context,
    controls,
    forget: (id) => detail.descriptions.forget(id),
    add,
  });
  const board = createTasksBoard(context, controls, () => {
    if (renderLater) render();
  });
  const listPane = document.createElement('div');
  listPane.className = 'task-list';
  listPane.append(
    top,
    add,
    filterBar.element,
    list.element,
    board.hint,
    board.element,
    table.element,
    announcer,
  );
  const detail = createTaskDetail({
    context,
    controls,
    picker,
    mountEditor,
    starButton,
    onTaskShown,
    openPage,
    startRun,
    openRun,
    showList: (shown) => {
      listPane.hidden = !shown;
    },
    focusList: (was) => {
      const row = was
        ? root.querySelector<HTMLElement>(
            `[data-focus-key="${CSS.escape(`${was}:open`)}"]`,
          )
        : undefined;
      (row ?? add).focus();
    },
  });
  root.replaceChildren(
    listPane,
    detail.element,
    picker.element,
    confirm.element,
  );

  // Only buttons: a menu or date field opens a native popup, and the
  // pointer may never be reported released.
  root.addEventListener(
    'pointerdown',
    (event) => {
      if ((event.target as Element | null)?.closest?.('button')) {
        pressing = true;
      }
    },
    true,
  );
  /** Draws what waited, once nothing holds it back. */
  const catchUpLater = () =>
    setTimeout(() => {
      if (renderLater && !held()) render();
    }, 0);
  const released = () => {
    if (!pressing) return;
    pressing = false;
    // After the click that follows, so it still finds its element.
    catchUpLater();
  };
  document.addEventListener('pointerup', released, true);
  document.addEventListener('pointercancel', released, true);
  document.addEventListener('keydown', released, true);
  window.addEventListener('blur', released);
  // Leaving a priority menu or date field draws what waited for it.
  root.addEventListener('focusout', () => {
    if (renderLater) catchUpLater();
  });

  /**
   * A field the user is in: a redraw would rebuild it, losing a half-typed
   * date or closing an open menu.
   */
  function editingField(): boolean {
    const active = document.activeElement;
    return (
      active instanceof HTMLElement &&
      root.contains(active) &&
      (active.classList.contains('task-due') ||
        active.classList.contains('task-priority') ||
        active.classList.contains('task-kind-select') ||
        active.classList.contains('task-parent-select'))
    );
  }

  /** True while redraws wait: a drag, a pressed button or a field in use. */
  function held(): boolean {
    return Boolean(board.dragging) || pressing || editingField();
  }

  // Redraw after midnight, so "overdue" and "this week" move on.
  const atMidnight = () => {
    const now = new Date();
    const next = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      0,
      0,
      5,
    );
    setTimeout(() => {
      if (!root.hidden) render();
      atMidnight();
    }, next.getTime() - now.getTime());
  };
  atMidnight();

  add.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const title = add.value.trim();
    if (!title) return;
    event.preventDefault();
    add.value = '';
    run(
      api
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
            // Shown even when the filters would hide it.
            if (isFiltered(context.filters)) context.pinned.add(task.id);
            render();
          },
          (error: unknown) => {
            // Give the text back, so nothing typed is lost.
            if (!add.value) add.value = title;
            throw error;
          },
        ),
    );
  });

  async function refresh(): Promise<void> {
    const ticket = ++requested;
    let listed: Task[];
    let listedLabels: typeof context.labels;
    let before: number;
    do {
      before = context.changes;
      [listed, listedLabels] = await Promise.all([
        api.call('tasks.list'),
        api.call('taskLabels.list'),
      ]);
      // A change of ours landed while the list was on its way: it may be stale.
    } while (before !== context.changes && ticket === requested);
    if (ticket !== requested) return;
    context.tasks = listed;
    context.labels = listedLabels;
    context.labelsLoaded = true;
    context.tasksLoaded = true;
    for (const id of context.typing.keys()) {
      if (!context.tasks.some((task) => task.id === id)) {
        context.typing.delete(id);
      }
    }
    render();
  }

  api.onHostEvent((event: HostEvent) => {
    if (
      context.openId &&
      ((event.event === 'taskMentions.changed' &&
        event.data.ids.includes(context.openId)) ||
        event.event === 'pages.changed')
    ) {
      // Pages that mention it were edited, renamed or deleted.
      run(detail.loadMentions());
    }
    if (event.event !== 'tasks.changed') return;
    // A burst of changes needs only one list.
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => run(refresh()), 100);
  });

  /**
   * Applies a task's priority, due date, labels, kind and parent from the
   * host, and only those: its status may have moved since, in a call still
   * on its way.
   */
  function mergeFields(changed: Task): void {
    merge(
      context.tasks
        .filter((task) => task.id === changed.id)
        .map((task) => ({
          ...task,
          priority: changed.priority,
          dueDate: changed.dueDate,
          labels: changed.labels,
          kind: changed.kind,
          parentId: changed.parentId,
        })),
    );
  }

  /** Applies tasks the host returned after a change. */
  function merge(changed: readonly Task[]): void {
    context.changes += 1;
    const byId = new Map(changed.map((task) => [task.id, task]));
    context.tasks = context.tasks.map((task) => byId.get(task.id) ?? task);
    render();
  }

  /**
   * Moves a task to `index` within `status` (the end if left out). The view
   * shows the move at once; the host's answer, or a fresh list if it fails,
   * settles it. A task with open subtasks that moves to Done first asks what
   * to do with them; then this returns false and the move waits.
   */
  function move(
    id: string,
    status: TaskStatus,
    index?: number,
    subtasks?: SubtasksOnDone,
  ): boolean {
    const { tasks } = context;
    const task = tasks.find((t) => t.id === id);
    if (!task) return true;
    const others = groupByStatus(tasks)[status].filter((t) => t.id !== id);
    const at = Math.min(index ?? others.length, others.length);
    const now = groupByStatus(tasks)[task.status].indexOf(task);
    if (task.status === status && (index === undefined || now === at)) {
      return true;
    }
    const open =
      status === 'done' && task.status !== 'done' ? openInside(tasks, id) : [];
    if (open.length > 0 && subtasks === undefined) {
      const active = document.activeElement as HTMLElement | null;
      const from = root.contains(active) ? active?.dataset.focusKey : undefined;
      // Whatever shows the task as done already (a ticked box) goes back.
      render();
      void confirm
        .ask(
          task.key,
          task.title,
          open.length,
          task.kind === 'epic' ? 'task' : 'subtask',
        )
        .then((choice) => {
          if (choice) {
            move(id, status, index, choice);
            announcer.textContent =
              choice === 'done'
                ? `${task.key} and ${open.length} open ${open.length === 1 ? 'task' : 'tasks'} inside moved to Done.`
                : `${task.key} moved to Done; its subtasks stay open.`;
          } else announcer.textContent = `${task.key} was not moved.`;
          // A newer question keeps the focus it was given.
          if (from && !confirm.open) focusKey(from);
        });
      return false;
    }
    context.changes += 1;
    context.tasks = planMoveWithSubtasks(tasks, id, status, at, subtasks);
    render();
    movesInFlight += 1;
    api
      .call('tasks.move', {
        id,
        status,
        index: at,
        ...(subtasks ? { subtasks } : {}),
      })
      .then(
        (changed) => {
          movesInFlight -= 1;
          // A later move is already on screen; its own answer comes next.
          if (movesInFlight === 0) merge(changed);
          else context.changes += 1;
        },
        (error: unknown) => {
          movesInFlight -= 1;
          announcer.textContent = `Could not move ${task.key}.`;
          onError(error);
          run(refresh());
        },
      );
    return true;
  }

  /** Sends a change of fields; the answer settles it. */
  function setFields(
    task: Task,
    fields: TaskFieldChange,
    onDone?: () => void,
  ): void {
    context.changes += 1;
    if (isFiltered(context.filters)) context.pinned.add(task.id);
    api.call('tasks.setFields', { id: task.id, ...fields }).then(
      (changed) => {
        onDone?.();
        mergeFields(changed);
        // Tasks inside it moved along, and its parent may have changed.
        if (changed.projectId !== task.projectId) {
          if (
            context.project !== undefined &&
            changed.projectId !== context.project
          ) {
            announcer.textContent = `${task.key} moved to another project.`;
          }
          run(refresh());
        }
      },
      (error: unknown) => {
        onDone?.();
        announcer.textContent = `Could not change ${task.key}.`;
        onError(error);
        run(refresh());
      },
    );
  }

  function focusKey(key: string): void {
    root
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)
      ?.focus();
  }

  function setLayout(value: TasksLayout): void {
    if (context.layout === value) return;
    context.layout = value;
    try {
      storage.setItem(LAYOUT_KEY, value);
    } catch {
      // Not remembered, but the switch still works.
    }
    render();
  }

  function render(): void {
    onTasks(context.tasks);
    if (held()) {
      renderLater = true;
      return;
    }
    renderLater = false;
    const { openId } = context;
    if (openId && !context.tasks.some((task) => task.id === openId)) {
      // Deleted elsewhere: there is nothing left to save its text to.
      detail.descriptions.forget(openId);
      detail.close();
    }
    detail.renderHead();
    // Keep the caret where it was if the user is typing in a row.
    const active = document.activeElement as HTMLElement | null;
    const focus = root.contains(active) ? active?.dataset.focusKey : undefined;
    // Only text fields have a caret; a checkbox throws on setSelectionRange.
    const selection =
      active instanceof HTMLInputElement && active.selectionStart !== null
        ? [active.selectionStart, active.selectionEnd]
        : undefined;

    root.dataset.layout = context.layout;
    for (const button of layoutButtons) {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.layout === context.layout),
      );
    }
    filterBar.render();
    list.render();
    board.render();
    table.render();
    detail.renderFields();
    picker.render();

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

  return {
    async show(taskId) {
      board.endStrayDrag();
      root.hidden = false;
      await refresh();
      if (taskId && context.tasks.some((task) => task.id === taskId)) {
        await detail.open(taskId);
      } else if (!context.openId) {
        add.focus();
      } else {
        onTaskShown?.(context.openId);
      }
    },
    hide() {
      root.hidden = true;
      // A question about subtasks has nothing to come back to.
      confirm.cancel();
      if (context.openId) detail.close();
    },
    get visible() {
      return !root.hidden;
    },
    async refresh() {
      await refresh();
      if (context.openId) await detail.loadMentions();
    },
    saveNow: () => detail.descriptions.saveNow(),
    catchUp: async () => {
      await Promise.all([
        detail.descriptions.catchUp(),
        detail.loadRuns().catch(() => {}),
      ]);
    },
    setProject(id) {
      if (id === context.project) return;
      context.project = id;
      // Pinned tasks belong to the filters of the project left behind.
      context.pinned.clear();
      if (context.openId && context.project !== undefined) {
        const open = context.tasks.find((t) => t.id === context.openId);
        if (open && open.projectId !== context.project) detail.close();
      }
      if (!root.hidden) render();
    },
  };
}
