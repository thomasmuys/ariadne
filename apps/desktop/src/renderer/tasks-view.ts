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
import { followList, withRows } from './list-changes.ts';
import type { StarButton } from './shortcuts.ts';
import { createFieldsDialog } from './custom-fields/fields-dialog.ts';
import { createSprintsDialog } from './sprints/sprints-dialog.ts';
import { createSubtasksConfirm } from './subtasks-confirm.ts';
import { createTaskControls } from './task-controls.ts';
import type { MountedEditor } from './task-descriptions.ts';
import { createTaskDetail } from './task-detail.ts';
import { createSavedViews } from './saved-views/saved-views.ts';
import { createViewTabs } from './saved-views/view-tabs.ts';
import { storedFilters } from './task-fields.ts';
import { createTaskFilterBar } from './task-filter-bar.ts';
import {
  copiesAndRepeats,
  groupByStatus,
  openInside,
  planMoveWithSubtasks,
  withChanged,
  withFields,
} from './task-moves.ts';
import { createTaskCalendar } from './task-calendar-view.ts';
import { createLayoutSwitch, storedLayout } from './task-layout-switch.ts';
import { storedTable } from './task-table.ts';
import { createTaskTableView } from './task-table-view.ts';
import { createTasksBoard } from './tasks-board.ts';
import { sendFields, type TasksContext } from './tasks-context.ts';
import { createTasksEmpty } from './tasks-empty.ts';
import { createTasksList } from './tasks-list.ts';
import { createTaskSelection } from './task-selection/task-selection.ts';
import { createNewTaskBox } from './new-task.ts';
import { createViewHead, createViewToolbar } from './view-head.ts';
import { el, isTextField } from './dom.ts';
import { everyMidnight } from './midnight.ts';
import { createDeleteUndo, type TaskTrashOptions } from './task-delete-undo.ts';

export interface TasksViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'openWebLink'>;
  onError: (error: unknown) => void;
  /** Shows a task's description in an editor inside `element`. */
  mountEditor(element: HTMLElement, doc: Y.Doc, label: string): MountedEditor;
  /**
   * Remembers the layout, the filters, the table's columns and the saved view
   * each project shows. Defaults to `localStorage`.
   */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Stars the open task; shown next to its title. */
  starButton?: StarButton;
  /** Called with the task the detail pane shows, or undefined when it closes. */
  onTaskShown?(id: string | undefined): void;
  /** Called after this view renamed or deleted a task. */
  onTasksChanged?(): void;
  /** The notice that offers Undo after a delete, and the sidebar's Trash. */
  trash?: TaskTrashOptions;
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
  /**
   * Loads the tasks and shows task `taskId` if given (its title focused for
   * `focus: 'title'`, as for a new task), else the list.
   */
  show(taskId?: string, focus?: 'title'): Promise<void>;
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
 * The tasks, as a list, a board, a table or a calendar (see `tasks-list.ts`,
 * `tasks-board.ts`, `task-table-view.ts` and `task-calendar-view.ts`), with
 * filters shared by all of them and one open task at a time
 * (`task-detail.ts`). This module holds them together: it owns the tasks,
 * fetches and moves them, and decides when it is safe to redraw.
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
  trash,
  openPage = () => {},
  startRun,
  openRun,
  onTasks = () => {},
  today = () => localDay(),
  projects = () => [],
}: TasksViewOptions): TasksView {
  /** Counts lists asked for, so an older answer never replaces a newer one. */
  let requested = 0;
  /** A redraw asked for while held; it waits so nothing moves under the user. */
  let renderLater = false;
  let shows = 0; // Counts shows: a slower earlier one gives way.
  /**
   * A button is pressed and not released yet. A redraw then would replace
   * the element under the pointer and lose the click, for example when
   * leaving a field saves it on the way to opening a card.
   */
  let pressing = false;
  /** Moves sent and not answered yet; only the last answer is applied. */
  let movesInFlight = 0;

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
    sprints: [],
    fields: [],
    labelsLoaded: false,
    tasksLoaded: false,
    project: undefined,
    layout: storedLayout(storage),
    filters: storedFilters(storage),
    table: storedTable(storage),
    savedView: undefined,
    openId: undefined,
    changes: 0,
    typing: new Map(),
    pinned: new Set(),
    selected: new Set(),
    run,
    announce: (text) => {
      announcer.textContent = text;
    },
    remember: () => savedViews.remember(),
    render,
    refresh,
    merge,
    mergeFields,
    move,
    setFields: (task, fields, onDone) =>
      sendFields(context, task, fields, onDone),
    openTask: (id) => detail.open(id),
    tasksChanged: () => onTasksChanged?.(),
    deleted: (text, trashed) => deleteUndo.deleted(text, trashed),
    undoDelete: () => deleteUndo.undo(),
    focusKey,
  };
  const deleteUndo = createDeleteUndo(context, trash);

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
  const savedViews = createSavedViews(context);
  const viewTabs = createViewTabs(context, savedViews);

  const sprints = createSprintsDialog(context);
  const fieldsDialog = createFieldsDialog(context);
  const head = createViewHead(fieldsDialog.opener, sprints.opener);
  head.title.textContent = 'Tasks';
  const layoutSwitch = createLayoutSwitch(context);
  const newTask = createNewTaskBox(context);
  const add = newTask.input;
  // Says where a card went after a keyboard move.
  const announcer = el('div', { className: 'visually-hidden' });
  announcer.setAttribute('role', 'status');
  // Asks what happens to open subtasks when their parent moves to Done.
  const confirm = createSubtasksConfirm();

  const table = createTaskTableView(context, controls);
  const filterBar = createTaskFilterBar(context, table.columnsMenu);
  const toolbar = createViewToolbar(layoutSwitch.element, filterBar.element);
  const list = createTasksList({
    context,
    controls,
    forget: (id) => detail.descriptions.forget(id),
    add,
  });
  const drawWaiting = () => {
    if (renderLater) render();
  };
  const board = createTasksBoard(context, controls, drawWaiting);
  const calendar = createTaskCalendar(context, controls, drawWaiting);
  const layouts = [list, board, table, calendar].map((part) => part.element);
  const empty = createTasksEmpty(context, [...layouts, board.hint], add);
  const listPane = el('div', { className: 'task-list' });
  const selection = createTaskSelection(context, listPane);
  listPane.append(
    head.element,
    viewTabs.element,
    toolbar,
    newTask.element,
    empty.element,
    board.hint,
    ...layouts,
    announcer,
    selection.bar,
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
      if (!was || !focusKey(`${was}:open`)) add.focus();
    },
  });
  root.replaceChildren(
    listPane,
    detail.element,
    picker.element,
    confirm.element,
    sprints.element,
    fieldsDialog.element,
    calendar.dialog,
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
   * date or closing an open menu (any picker whose menu is open).
   */
  function editingField(): boolean {
    const active = document.activeElement;
    return (
      active instanceof HTMLElement &&
      root.contains(active) &&
      active.matches(
        '.task-due, .task-priority, .task-kind-select, .task-parent-select, .task-sprint-select, .task-field-value, .task-repeat-gap-input, .task-reminder-at, [aria-expanded="true"]',
      )
    );
  }

  /** True while redraws wait: a drag, a pressed button or a field in use. */
  function held(): boolean {
    return (
      Boolean(board.dragging ?? calendar.dragging) || pressing || editingField()
    );
  }

  // Redraw after midnight, so "overdue" and "this week" move on.
  everyMidnight(() => {
    if (!root.hidden) render();
  });

  /** Fetches the saved views, and draws if that changed what shows. */
  async function loadViews(): Promise<void> {
    await savedViews.load();
    render();
  }

  async function refresh(): Promise<void> {
    const ticket = ++requested;
    let listed: Task[];
    let listedLabels: typeof context.labels;
    let listedSprints: typeof context.sprints;
    let listedFields: typeof context.fields;
    let before: number;
    do {
      before = context.changes;
      [listed, listedLabels, listedSprints, listedFields] = await Promise.all([
        api.call('tasks.list'),
        api.call('taskLabels.list'),
        api.call('sprints.list'),
        api.call('customFields.list'),
      ]);
      // A change of ours landed while the list was on its way: it may be stale.
    } while (before !== context.changes && ticket === requested);
    if (ticket !== requested) return;
    context.tasks = listed;
    context.labels = listedLabels;
    context.sprints = listedSprints;
    context.fields = listedFields;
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
    if (event.event === 'savedViews.changed') run(loadViews());
    if (event.event === 'tasks.changed') tasksChanged(event.data);
  });

  // A burst of changes at a time: the tasks they touched, or every list
  // again when labels, sprints or fields changed or a change was missed.
  const tasksChanged = followList<Task>((taken) => {
    if (taken.reload) run(refresh());
    // Until the first list lands, it holds these changes.
    if (taken.reload || !context.tasksLoaded) return;
    context.tasks = withRows(context.tasks, taken.rows);
    for (const id of taken.rows.removed) context.typing.delete(id);
    render();
  });

  /** Applies a task's fields (not its status) from the host. */
  function mergeFields(changed: Task): void {
    merge(
      context.tasks
        .filter((task) => task.id === changed.id)
        .map((task) => withFields(task, changed)),
    );
  }

  /** Applies tasks the host returned after a change, and adds copies it made. */
  function merge(changed: readonly Task[]): void {
    context.changes += 1;
    context.tasks = withChanged(context.tasks, changed);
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
          // A later move is already on screen; keep only this one's copies.
          if (movesInFlight === 0) merge(changed);
          else merge(copiesAndRepeats(context.tasks, changed));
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

  /**
   * Focuses the control of `key` (`<task id>:<part>`), drawing its row first
   * if a long list left it out. Says whether it found it.
   */
  function focusKey(key: string): boolean {
    const find = () =>
      root.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`);
    let target = find();
    if (!target) {
      const id = key.slice(0, key.indexOf(':'));
      if (list.reveal(id) || table.reveal(id)) target = find();
    }
    target?.focus();
    return target !== null;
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
    const caret =
      isTextField(active) && active.selectionStart !== null
        ? [active.selectionStart, active.selectionEnd]
        : undefined;

    root.dataset.layout = context.layout;
    viewTabs.render();
    layoutSwitch.render();
    filterBar.render();
    selection.render();
    list.render();
    board.render();
    table.render();
    calendar.render();
    empty.render();
    detail.renderFields();
    picker.render();
    sprints.render();
    fieldsDialog.render();

    if (focus) {
      const target = root.querySelector<HTMLElement>(
        `[data-focus-key="${CSS.escape(focus)}"]`,
      );
      target?.focus();
      if (isTextField(target) && caret) {
        target.setSelectionRange(caret[0] ?? null, caret[1] ?? null);
      }
    }
  }

  return {
    async show(taskId, focus) {
      const shown = ++shows;
      board.endStrayDrag();
      calendar.endStrayDrag();
      root.hidden = false;
      // The saved view first, so the tasks never show in another layout.
      await savedViews.load().catch(onError);
      await refresh();
      if (shown !== shows || root.hasAttribute('hidden')) return;
      if (taskId && context.tasks.some((task) => task.id === taskId)) {
        await detail.open(taskId, focus);
      } else if (context.openId) detail.close();
      else add.focus();
    },
    hide() {
      root.hidden = true;
      selection.clear();
      viewTabs.close();
      // A question about subtasks has nothing to come back to.
      confirm.cancel();
      sprints.close();
      fieldsDialog.close();
      calendar.close();
      if (context.openId) detail.close();
    },
    get visible() {
      return !root.hidden;
    },
    async refresh() {
      await Promise.all([refresh(), loadViews()]);
      if (context.openId) await detail.loadMentions();
    },
    saveNow: () => detail.descriptions.saveNow(),
    catchUp: async () => {
      await Promise.all([
        detail.descriptions.catchUp(),
        detail.catchUp().catch(() => {}),
      ]);
    },
    setProject(id) {
      if (id === context.project) return;
      context.project = id;
      // Pinned tasks belong to the filters of the project left behind.
      context.pinned.clear();
      // A name typed for the project left behind does not belong here.
      viewTabs.close();
      savedViews.projectChanged();
      if (context.openId && context.project !== undefined) {
        const open = context.tasks.find((t) => t.id === context.openId);
        if (open && open.projectId !== context.project) detail.close();
      }
      if (!root.hidden) render();
    },
  };
}
