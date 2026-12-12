import {
  localDay,
  type HostEvent,
  type SubtasksOnDone,
  type Task,
  type TaskStatus,
} from '@ariadne/contracts';
import { createLabelPicker } from '../label-picker.ts';
import { createFieldsDialog } from '../custom-fields/fields-dialog.ts';
import { createSprintsDialog } from '../sprints/sprints-dialog.ts';
import { createSubtasksConfirm } from '../subtasks-confirm.ts';
import { createTaskControls } from './task-controls.ts';
import { createTaskDetail, type TaskFocus } from './task-detail.ts';
import { createSavedViews } from '../saved-views/saved-views.ts';
import { createViewTabs } from '../saved-views/view-tabs.ts';
import { storedFilters } from './task-fields.ts';
import { createTaskFilterBar } from './parts/task-filter-bar.ts';
import {
  copiesAndRepeats,
  groupByStatus,
  openInside,
  planMoveWithSubtasks,
  withChanged,
  withFields,
} from './task-moves.ts';
import { createTaskCalendar } from './parts/task-calendar-view.ts';
import { createLayoutSwitch, storedLayout } from './task-layout-switch.ts';
import { storedTable } from './task-table.ts';
import { createTaskTableView } from './parts/task-table-view.ts';
import { createTasksBoard } from './parts/tasks-board.ts';
import { followTasks, sendFields, type TasksContext } from './tasks-context.ts';
import { createTasksEmpty } from './parts/tasks-empty.ts';
import { createTasksList } from './parts/tasks-list.ts';
import { createDisplayCommands } from './parts/display-commands.ts';
import { editingField } from './parts/editing-field.ts';
import { createTaskSelection } from '../task-selection/task-selection.ts';
import { followTaskKeys } from '../task-keys/task-keys.ts';
import type { CommandSource } from '../commands/registry.ts';
import { followTodayKey, type TodayKey } from '../today/today-toggle.ts';
import { createNewTaskBox } from '../new-task.ts';
import { createViewHead, createViewToolbar } from '../view-head.ts';
import { el, isTextField } from '../dom.ts';
import { everyMidnight } from '../midnight.ts';
import { createDeleteUndo } from './parts/task-delete-undo.ts';
import { latestAnswer, type Asked } from '../latest-answer.ts';
import type { TasksViewOptions } from './parts/tasks-view-options.ts';

export type { TasksViewOptions } from './parts/tasks-view-options.ts';

export interface TasksView {
  /**
   * Loads the tasks and shows task `taskId` if given (its title focused for
   * `title`, as for a new task, its comment box for `comment`), else the list.
   */
  show(taskId?: string, focus?: TaskFocus): Promise<void>;
  /** The task open in the view, if any. */
  readonly openId: string | undefined;
  /** Ctrl+T: the selected, focused or open tasks go into Today, or out. */
  readonly today: TodayKey;
  /** Ctrl+K's actions on the task with focus, or the selected tasks. */
  readonly commands: CommandSource;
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
  archivedProjects = () => [],
}: TasksViewOptions): TasksView {
  /** Only the newest list asked for is shown. */
  const lists = latestAnswer();
  /** A redraw asked for while held; it waits so nothing moves under the user. */
  let renderLater = false;
  const shows = latestAnswer(); // A slower earlier show gives way.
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
    openPage,
    storage,
    today,
    projects,
    archivedProjects,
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
    changes: latestAnswer(),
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
    setFields: (task, fields, onDone, sent) =>
      sendFields(context, task, fields, { onDone, sent }),
    openTask: (id, focus) => detail.open(id, focus),
    tasksChanged: () => onTasksChanged?.(),
    deleted: (text, trashed) => deleteUndo.deleted(text, trashed),
    undoDelete: () => deleteUndo.undo(),
    focusKey,
  };
  const deleteUndo = createDeleteUndo(context, trash);
  const notify = trash?.notify;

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
  const { input: add, startIn } = newTask;
  // Says where a card went after a keyboard move.
  const announcer = el('div', { className: 'visually-hidden' });
  announcer.setAttribute('role', 'status');
  // Asks what happens to open subtasks when their parent moves to Done.
  const confirm = createSubtasksConfirm();

  const table = createTaskTableView(context, controls);
  const filterBar = createTaskFilterBar(context, table.columnsMenu);
  const toolbar = createViewToolbar(layoutSwitch.element, filterBar.element);
  const drawWaiting = () => {
    if (renderLater) render();
  };
  const list = createTasksList({
    context,
    controls,
    forget: (id) => detail.descriptions.forget(id),
    add,
    addIn: startIn,
    change: (change, ids) => selection.change(change, ids),
    drawWaiting,
  });
  const board = createTasksBoard(context, controls, drawWaiting, startIn);
  const calendar = createTaskCalendar(context, controls, drawWaiting, notify);
  const layouts = [list, board, table, calendar].map((part) => part.element);
  const empty = createTasksEmpty(context, [...layouts, board.hint], add);
  const listPane = el('div', { className: 'task-list' });
  const selection = createTaskSelection(context, listPane);
  // The selection's changes go through its bar, so one Undo takes them back.
  const toggle = followTodayKey(context, {
    changeSelected(change) {
      if (context.selected.size === 0) return false;
      selection.change(change);
      return true;
    },
  });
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
  const displayCommands = createDisplayCommands({
    context,
    display: filterBar.display,
    foldAll: (folded) => list.foldAll(folded),
    showing: () => !root.hidden && !listPane.hidden,
  });
  const keys = followTaskKeys({
    context,
    pane: listPane,
    change: (change, ids) => selection.change(change, ids),
    toggleSelected: (id) => selection.toggle(id),
  });
  const detail = createTaskDetail({
    context,
    controls,
    picker,
    mountEditor,
    notify,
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
    ...calendar.dialogs,
    keys.element,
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

  /** True while redraws wait: a drag, a pressed button or a field in use. */
  function held(): boolean {
    return (
      Boolean(board.dragging ?? list.dragging ?? calendar.dragging) ||
      pressing ||
      editingField(root)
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

  // Changes a burst at a time, once this view's own moves have landed.
  const taskChanges = followTasks(context, () => movesInFlight > 0);

  async function refresh(): Promise<void> {
    const asked = lists.ask();
    let listed: Task[];
    let listedLabels: typeof context.labels;
    let listedSprints: typeof context.sprints;
    let listedFields: typeof context.fields;
    let before: Asked;
    do {
      before = context.changes.last();
      [listed, listedLabels, listedSprints, listedFields] = await Promise.all([
        taskChanges.load(() => api.call('tasks.list')),
        api.call('taskLabels.list'),
        api.call('sprints.list'),
        api.call('customFields.list'),
      ]);
      // A change of ours landed while the list was on its way: it may be stale.
    } while (before.stale() && !asked.stale());
    if (asked.stale()) return;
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
    if (event.event === 'tasks.changed') taskChanges.add(event.data);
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
    context.changes.drop();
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
    context.changes.drop();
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
      // A row's copy in another label group (`<id>~<group>:…`) is its task's.
      const id = key.slice(0, key.indexOf(':')).split('~')[0] ?? '';
      if (list.reveal(id) || table.reveal(id) || board.reveal(id)) {
        target = find();
      }
    }
    target?.focus();
    return target !== null && document.activeElement === target;
  }

  function render(): void {
    onTasks(context.tasks);
    // Hidden, it draws when shown: an agent's changes otherwise redraw it
    // under every keystroke in a page (#799).
    if (root.hidden || held()) {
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

    if (focus) restoreFocus(focus, caret);
  }

  /** Puts the keyboard back on `focus`, else on Add (its row is folded away). */
  function restoreFocus(focus: string, caret?: (number | null)[]): void {
    const target = focusKey(focus) ? document.activeElement : null;
    if (isTextField(target) && caret) {
      target.setSelectionRange(caret[0] ?? null, caret[1] ?? null);
    } else if (document.activeElement === document.body) add.focus();
  }

  return {
    async show(taskId, focus) {
      const shown = shows.ask();
      for (const part of [board, list, calendar]) part.endStrayDrag();
      root.hidden = false;
      if (renderLater) render();
      // The saved view first, so the tasks never show in another layout.
      await savedViews.load().catch(onError);
      await refresh();
      if (shown.stale() || root.hasAttribute('hidden')) return;
      if (taskId && context.tasks.some((task) => task.id === taskId)) {
        await detail.open(taskId, focus);
      } else if (context.openId) detail.close();
      else add.focus();
    },
    hide() {
      root.hidden = true;
      keys.close();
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
    get openId() {
      return root.hidden ? undefined : context.openId;
    },
    commands: () => [...keys.commands(), ...displayCommands()],
    today: {
      toggle,
      ready: () => context.selected.size > 0 || context.openId !== undefined,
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
