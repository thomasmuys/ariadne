import {
  childrenOf,
  descendantsOf,
  DUE_FILTERS,
  localDay,
  parentOptions,
  placementProblem,
  PRIORITY_FILTERS,
  progressOf,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type HostEvent,
  type PageRef,
  type SubtasksOnDone,
  type Project,
  type Task,
  type TaskKind,
  type TaskLabel,
  type TaskPriority,
  type TaskStatus,
} from '@ariadne/contracts';
import type * as Y from 'yjs';
import type { AriadneBridge } from '../ipc.ts';
import { createLabelPicker } from './label-picker.ts';
import type { StarButton } from './shortcuts.ts';
import {
  DUE_FILTER_LABELS,
  dueText,
  fillSelect,
  filterTasks,
  FILTERS_KEY,
  GROUP_LABELS,
  isFiltered,
  isOverdue,
  labelChip,
  laneOf,
  NO_FILTERS,
  parseFilters,
  PRIORITY_FILTER_LABELS,
  PRIORITY_LABELS,
  SORT_LABELS,
  sortTasks,
  TASK_GROUPS,
  TASK_SORTS,
  type TaskFilters,
} from './task-fields.ts';
import { createSubtasksConfirm } from './subtasks-confirm.ts';
import {
  COLUMN_LABELS,
  FIXED_COLUMNS,
  moveShownColumn,
  nextSort,
  parseTableSettings,
  setHidden,
  shownColumns as tableColumns,
  sortTable,
  TABLE_KEY,
  type TableColumn,
  type TableSettings,
} from './task-table.ts';
import {
  createTaskDescriptions,
  type MountedEditor,
  type SaveState,
} from './task-descriptions.ts';

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
};

/**
 * How the tasks are laid out: one list of sections, one column per status,
 * or a table with a row per task and a column per field.
 */
export type TasksLayout = 'list' | 'board' | 'table';
export const TASK_LAYOUTS: readonly TasksLayout[] = ['list', 'board', 'table'];
const LAYOUT_NAMES: Record<TasksLayout, string> = {
  list: 'List',
  board: 'Board',
  table: 'Table',
};
export const LAYOUT_KEY = 'ariadne.tasks.layout';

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

/**
 * The tasks after moving `id` to `index` within `status`, numbered the way
 * the host numbers them: the index counts the other tasks in that status, and
 * the column the task left closes its gap.
 */
export function planMove(
  tasks: readonly Task[],
  id: string,
  status: TaskStatus,
  index: number,
): Task[] {
  const moved = tasks.find((task) => task.id === id);
  if (!moved) return [...tasks];
  const columns = groupByStatus(tasks.filter((task) => task.id !== id));
  const target = columns[status];
  target.splice(Math.min(index, target.length), 0, { ...moved, status });
  const placed = new Map<string, Task>();
  for (const column of TASK_STATUSES) {
    columns[column].forEach((task, position) => {
      const same = task.position === position && task.status === column;
      placed.set(task.id, same ? task : { ...task, status: column, position });
    });
  }
  return tasks.map((task) => placed.get(task.id) ?? task);
}

/**
 * Like `planMove`, and with `subtasks: 'done'` also moves every open task
 * inside `id` to the end of Done in board order, as the host does.
 */
export function planMoveWithSubtasks(
  tasks: readonly Task[],
  id: string,
  status: TaskStatus,
  index: number,
  subtasks: SubtasksOnDone | undefined,
): Task[] {
  let planned = planMove(tasks, id, status, index);
  if (status !== 'done' || subtasks !== 'done') return planned;
  const order = (task: Task) => TASK_STATUSES.indexOf(task.status);
  const open = descendantsOf(tasks, id)
    .filter((task) => task.status !== 'done')
    .sort((a, b) => order(a) - order(b) || a.position - b.position);
  for (const task of open) {
    planned = planMove(planned, task.id, 'done', Number.MAX_SAFE_INTEGER);
  }
  return planned;
}

/** Open tasks inside `id`, at any depth. */
export function openInside(tasks: readonly Task[], id: string): Task[] {
  return descendantsOf(tasks, id).filter((task) => task.status !== 'done');
}

/**
 * Where a card dropped at height `y` lands, given the vertical middles of the
 * other cards in that column, top to bottom.
 */
export function dropIndex(middles: readonly number[], y: number): number {
  let index = 0;
  while (index < middles.length && (middles[index] ?? 0) < y) index += 1;
  return index;
}

export interface TasksViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  onError: (error: unknown) => void;
  /** Shows a task's description in an editor inside `element`. */
  mountEditor(element: HTMLElement, doc: Y.Doc): MountedEditor;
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

const SAVE_LABELS: Record<SaveState, string> = {
  saved: 'Saved',
  pending: 'Editing…',
  saving: 'Saving…',
  failed: 'Not saved yet, will retry',
};

/**
 * The tasks, as a list or a board. The list has one section per status and
 * per task a checkbox to finish or reopen it, its title (edited in place), a
 * status menu and a delete button that asks twice. The board has one column
 * per status with cards that move by dragging or with Alt and the arrow keys.
 * Both share a field to add tasks; the choice between them is remembered.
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
  onTasks = () => {},
  today = () => localDay(),
  projects = () => [],
}: TasksViewOptions): TasksView {
  let tasks: Task[] = [];
  /** The project shown, or undefined for all of them. */
  let project: string | undefined;
  /**
   * The tasks of the project shown. `tasks` keeps all of them, since moves
   * are numbered among every task in a status, as the host numbers them.
   */
  const scoped = () =>
    project === undefined
      ? tasks
      : tasks.filter((task) => task.projectId === project);
  let labels: TaskLabel[] = [];
  /** Labels are known; until then a stored label filter is kept as is. */
  let labelsLoaded = false;
  /** Tasks are known; until then a stored epic filter is kept as is. */
  let tasksLoaded = false;
  /** Due dates typed but not stored yet, by task id. */
  const dueTyping = new Map<string, string>();
  const dueTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Titles typed but not stored yet, by task id; kept over refreshed ones. */
  const typing = new Map<string, string>();
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counts lists asked for, so an older answer never replaces a newer one. */
  let requested = 0;
  /** Counts changes this view made, to spot lists fetched before one landed. */
  let changes = 0;

  let layout: TasksLayout = 'list';
  try {
    const stored = storage.getItem(LAYOUT_KEY);
    if (stored === 'board' || stored === 'table') layout = stored;
  } catch {
    // Storage unavailable: start on the list.
  }
  /** The card being dragged, if any. */
  let dragging: string | undefined;
  /** A redraw asked for mid-drag; it waits so the dragged card stays put. */
  let renderLater = false;
  /**
   * A button is pressed and not released yet. A redraw then would replace
   * the element under the pointer and lose the click, for example when
   * leaving a field saves it on the way to opening a card.
   */
  let pressing = false;
  /** Moves sent and not answered yet; only the last answer is applied. */
  let movesInFlight = 0;

  let filters: TaskFilters = { ...NO_FILTERS };
  try {
    filters = parseFilters(storage.getItem(FILTERS_KEY));
  } catch {
    // Storage unavailable: show everything.
  }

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
  // Filters and order, shared by the list and the board.
  const filterBar = document.createElement('div');
  filterBar.className = 'task-filters';
  filterBar.setAttribute('role', 'group');
  filterBar.setAttribute('aria-label', 'Filter and sort');
  const priorityFilter = fillSelect(
    document.createElement('select'),
    PRIORITY_FILTERS,
    PRIORITY_FILTER_LABELS,
  );
  priorityFilter.setAttribute('aria-label', 'Filter by priority');
  const dueFilter = fillSelect(
    document.createElement('select'),
    DUE_FILTERS,
    DUE_FILTER_LABELS,
  );
  dueFilter.setAttribute('aria-label', 'Filter by due date');
  const labelFilter = document.createElement('select');
  labelFilter.setAttribute('aria-label', 'Filter by label');
  const epicFilter = document.createElement('select');
  epicFilter.setAttribute('aria-label', 'Filter by epic');
  const groupSelect = fillSelect(
    document.createElement('select'),
    TASK_GROUPS,
    GROUP_LABELS,
  );
  groupSelect.setAttribute('aria-label', 'Group the board');
  const sortSelect = fillSelect(
    document.createElement('select'),
    TASK_SORTS,
    SORT_LABELS,
  );
  sortSelect.setAttribute('aria-label', 'Sort by');
  const clearFilters = document.createElement('button');
  clearFilters.type = 'button';
  clearFilters.className = 'clear-filters';
  clearFilters.textContent = 'Clear filters';
  const filterSummary = document.createElement('span');
  filterSummary.className = 'filter-summary';
  filterSummary.setAttribute('aria-live', 'polite');
  // The table's columns: which show, and in what order.
  const columnsMenu = document.createElement('details');
  columnsMenu.className = 'table-columns';
  const columnsToggle = document.createElement('summary');
  columnsToggle.textContent = 'Columns';
  const columnsList = document.createElement('ul');
  columnsList.setAttribute('aria-label', 'Table columns');
  columnsMenu.append(columnsToggle, columnsList);
  columnsMenu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !columnsMenu.open) return;
    event.preventDefault();
    event.stopPropagation();
    columnsMenu.open = false;
    columnsToggle.focus();
  });
  // Clicking anywhere else closes it, as a menu would.
  document.addEventListener('pointerdown', (event) => {
    if (columnsMenu.open && !columnsMenu.contains(event.target as Node)) {
      columnsMenu.open = false;
    }
  });
  filterBar.append(
    priorityFilter,
    dueFilter,
    labelFilter,
    epicFilter,
    sortSelect,
    groupSelect,
    columnsMenu,
    clearFilters,
    filterSummary,
  );
  const onFilter = (change: Partial<TaskFilters>) => {
    filters = { ...filters, ...change };
    pinned.clear();
    saveFilters();
    render();
  };
  function saveFilters(): void {
    try {
      storage.setItem(FILTERS_KEY, JSON.stringify(filters));
    } catch {
      // Not remembered, but the filter still works.
    }
  }
  priorityFilter.addEventListener('change', () =>
    onFilter({ priority: priorityFilter.value as TaskFilters['priority'] }),
  );
  dueFilter.addEventListener('change', () =>
    onFilter({ due: dueFilter.value as TaskFilters['due'] }),
  );
  labelFilter.addEventListener('change', () =>
    onFilter({ label: labelFilter.value }),
  );
  epicFilter.addEventListener('change', () =>
    onFilter({ epic: epicFilter.value }),
  );
  sortSelect.addEventListener('change', () =>
    onFilter({ sort: sortSelect.value as TaskFilters['sort'] }),
  );
  groupSelect.addEventListener('change', () =>
    onFilter({ group: groupSelect.value as TaskFilters['group'] }),
  );
  clearFilters.addEventListener('click', () => {
    onFilter({ priority: 'any', due: 'any', label: 'any', epic: 'any' });
    priorityFilter.focus();
  });
  const sections = document.createElement('div');
  sections.className = 'task-sections';
  const board = document.createElement('div');
  board.className = 'task-board';
  // The table: a row per task, a column per field, edited in place.
  let table: TableSettings = parseTableSettings(null);
  try {
    table = parseTableSettings(storage.getItem(TABLE_KEY));
  } catch {
    // Storage unavailable: the default columns.
  }
  const tableWrap = document.createElement('div');
  tableWrap.className = 'task-table-wrap';
  const tableElement = document.createElement('table');
  tableElement.className = 'task-table';
  const tableCaption = document.createElement('caption');
  tableCaption.className = 'visually-hidden';
  tableCaption.textContent = 'Tasks';
  const tableHead = document.createElement('thead');
  const tableBody = document.createElement('tbody');
  tableElement.append(tableCaption, tableHead, tableBody);
  const tableEmpty = document.createElement('p');
  tableEmpty.className = 'task-table-empty';
  tableWrap.append(tableElement, tableEmpty);
  const hint = document.createElement('p');
  hint.id = 'task-board-hint';
  hint.className = 'task-board-hint';
  hint.textContent =
    'Drag cards to move them, or press Alt and an arrow key on a selected card.';
  // Says where a card went after a keyboard move.
  const announcer = document.createElement('div');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  // Asks what happens to open subtasks when their parent moves to Done.
  const confirm = createSubtasksConfirm();
  const listPane = document.createElement('div');
  listPane.className = 'task-list';
  listPane.append(
    top,
    add,
    filterBar,
    sections,
    hint,
    board,
    tableWrap,
    announcer,
  );

  // A drag the card never hears the end of (its element went away, or the
  // system cancelled it) must not leave the view frozen.
  const stray = () => {
    if (dragging) endDrag();
  };
  document.addEventListener('dragend', stray, true);
  document.addEventListener('drop', () => setTimeout(stray, 0), true);
  document.addEventListener('pointerdown', stray, true);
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
    return Boolean(dragging) || pressing || editingField();
  }

  /**
   * Tasks created or edited since the filters last changed. They stay in
   * view even if they no longer match, so they never vanish under the user.
   */
  const pinned = new Set<string>();

  /** The tasks the filters let through, plus pinned ones, in list order. */
  function visible(): Task[] {
    const inProject = scoped();
    const shown = new Set(
      filterTasks(inProject, filters, today()).map((task) => task.id),
    );
    return inProject.filter(
      (task) => shown.has(task.id) || pinned.has(task.id),
    );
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

  // One open task: its title, status and description.
  const detail = document.createElement('article');
  detail.className = 'task-detail';
  detail.hidden = true;
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'task-back';
  back.textContent = '← Tasks';
  const detailKey = document.createElement('span');
  detailKey.className = 'task-key';
  const detailTitle = document.createElement('input');
  detailTitle.className = 'task-detail-title';
  detailTitle.placeholder = 'Untitled';
  detailTitle.maxLength = 500;
  detailTitle.dataset.focusKey = 'detail:title';
  const detailStatus = statusSelect();
  detailStatus.dataset.focusKey = 'detail:status';
  const saveState = document.createElement('span');
  saveState.className = 'save-state';
  saveState.setAttribute('role', 'status');
  const head = document.createElement('div');
  head.className = 'task-detail-head';
  head.append(back, detailKey, detailTitle);
  if (starButton) head.append(starButton.element);
  head.append(detailStatus, saveState);
  // Priority, due date and labels of the open task.
  const detailFields = document.createElement('div');
  detailFields.className = 'task-fields task-detail-fields';
  // The tasks inside the open one, with a field to add more.
  const subtasks = document.createElement('section');
  subtasks.className = 'task-subtasks';
  const subtasksHead = document.createElement('div');
  subtasksHead.className = 'task-subtasks-head';
  const subtasksLabel = document.createElement('h2');
  subtasksLabel.id = 'task-subtasks-label';
  const subtasksProgress = document.createElement('progress');
  subtasksProgress.className = 'task-progress-bar';
  subtasksHead.append(subtasksLabel, subtasksProgress);
  const subtasksList = document.createElement('ul');
  subtasksList.setAttribute('aria-labelledby', subtasksLabel.id);
  const addSubtask = document.createElement('input');
  addSubtask.className = 'new-subtask';
  addSubtask.maxLength = 500;
  addSubtask.dataset.focusKey = 'detail:add-subtask';
  subtasks.append(subtasksHead, subtasksList, addSubtask);
  const descriptionLabel = document.createElement('h2');
  descriptionLabel.textContent = 'Description';
  const editorHost = document.createElement('div');
  editorHost.className = 'task-description';
  // The pages that mention the open task with a chip.
  const mentions = document.createElement('section');
  mentions.className = 'task-mentions';
  mentions.hidden = true;
  const mentionsLabel = document.createElement('h2');
  mentionsLabel.textContent = 'Mentioned in';
  const mentionsList = document.createElement('ul');
  mentions.append(mentionsLabel, mentionsList);
  detail.append(
    head,
    detailFields,
    subtasks,
    descriptionLabel,
    editorHost,
    mentions,
  );

  const run = (work: Promise<unknown>) => void work.catch(onError);

  const picker = createLabelPicker({
    api,
    onError,
    task: (id) => tasks.find((t) => t.id === id),
    labels: () => labels,
    onTask: (task) => mergeFields(task),
    onLabelsChanged: () => refresh(),
    restoreFocus: (id) =>
      root
        .querySelector<HTMLElement>(
          `[data-focus-key="${CSS.escape(`${id === openId ? 'detail' : id}:labels`)}"]`,
        )
        ?.focus(),
  });
  root.replaceChildren(listPane, detail, picker.element, confirm.element);

  const descriptions = createTaskDescriptions({
    api,
    mountEditor: (doc) => mountEditor(editorHost, doc),
    onSaveState: (state) => {
      saveState.dataset.state = state;
      saveState.textContent = SAVE_LABELS[state];
    },
    onError,
  });
  /** The task shown in the detail pane; set before its description loads. */
  let openId: string | undefined;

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
          ...(project === undefined ? {} : { projectId: project }),
        })
        .then(
          (task) => {
            changes += 1;
            tasks = [...tasks.filter((t) => t.id !== task.id), task];
            // Shown even when the filters would hide it.
            if (isFiltered(filters)) pinned.add(task.id);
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

  addSubtask.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const title = addSubtask.value.trim();
    const parentId = openId;
    if (!title || !parentId) return;
    event.preventDefault();
    addSubtask.value = '';
    api.call('tasks.create', { title, parentId }).then(
      (task) => {
        changes += 1;
        tasks = [...tasks.filter((t) => t.id !== task.id), task];
        if (isFiltered(filters)) pinned.add(task.id);
        announcer.textContent = `Added ${task.key} to ${
          tasks.find((t) => t.id === parentId)?.key ?? 'the task'
        }.`;
        render();
      },
      (error: unknown) => {
        // Give the text back, so nothing typed is lost.
        if (!addSubtask.value) addSubtask.value = title;
        announcer.textContent = 'Could not add the subtask.';
        onError(error);
        run(refresh());
      },
    );
  });

  async function refresh(): Promise<void> {
    const ticket = ++requested;
    let listed: Task[];
    let listedLabels: TaskLabel[];
    let before: number;
    do {
      before = changes;
      [listed, listedLabels] = await Promise.all([
        api.call('tasks.list'),
        api.call('taskLabels.list'),
      ]);
      // A change of ours landed while the list was on its way: it may be stale.
    } while (before !== changes && ticket === requested);
    if (ticket !== requested) return;
    tasks = listed;
    labels = listedLabels;
    labelsLoaded = true;
    tasksLoaded = true;
    for (const id of typing.keys()) {
      if (!tasks.some((task) => task.id === id)) typing.delete(id);
    }
    render();
  }

  api.onHostEvent((event: HostEvent) => {
    if (
      openId &&
      ((event.event === 'taskMentions.changed' &&
        event.data.ids.includes(openId)) ||
        event.event === 'pages.changed')
    ) {
      // Pages that mention it were edited, renamed or deleted.
      run(loadMentions());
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
      tasks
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
    changes += 1;
    const byId = new Map(changed.map((task) => [task.id, task]));
    tasks = tasks.map((task) => byId.get(task.id) ?? task);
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
    changes += 1;
    tasks = planMoveWithSubtasks(tasks, id, status, at, subtasks);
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
          else changes += 1;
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

  /** True when the board shows one row of columns per epic. */
  const grouped = () => layout === 'board' && filters.group === 'epic';

  /** The board row a task's card sits in, when the board is grouped. */
  const laneFor = (task: Task) => (grouped() ? laneOf(tasks, task) : undefined);

  /**
   * The tasks each status shows: filtered, in the chosen order. On a
   * grouped board, only those in `lane`; epics are rows there, not cards.
   */
  function shownColumns(lane?: string): Record<TaskStatus, Task[]> {
    const columns = groupByStatus(
      lane === undefined
        ? visible()
        : visible().filter(
            (task) => task.kind !== 'epic' && laneOf(tasks, task) === lane,
          ),
    );
    for (const status of TASK_STATUSES) {
      columns[status] = sortTasks(columns[status], filters.sort);
    }
    return columns;
  }

  /**
   * Moves a card with Alt and an arrow key, and says where it went. Up and
   * down swap it with the card shown next to it, wherever hidden cards sit.
   */
  function nudge(task: Task, key: string): boolean {
    const lane = laneFor(task);
    const shown = shownColumns(lane);
    const all = groupByStatus(tasks);
    const index = shown[task.status].findIndex((t) => t.id === task.id);
    const column = TASK_STATUSES.indexOf(task.status);
    let status = task.status;
    let to: number | undefined;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      if (filters.sort !== 'manual') {
        announcer.textContent = `Sorted by ${SORT_LABELS[filters.sort].toLowerCase()}. Choose Manual order to reorder cards.`;
        return true;
      }
      const down = key === 'ArrowDown';
      const neighbour = shown[task.status][index + (down ? 1 : -1)];
      if (!neighbour) return true;
      const others = all[task.status].filter((t) => t.id !== task.id);
      to = others.indexOf(neighbour) + (down ? 1 : 0);
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const next = TASK_STATUSES[column + (key === 'ArrowLeft' ? -1 : 1)];
      if (!next) return true;
      status = next;
      // Beside the card at the same height in the next column.
      const beside = shown[next][index];
      if (filters.sort === 'manual') {
        to = beside ? all[next].indexOf(beside) : all[next].length;
      }
    } else return false;
    // A question about open subtasks speaks for itself.
    if (!move(task.id, status, to)) return true;
    const column2 = shownColumns(lane)[status];
    const at = column2.findIndex((t) => t.id === task.id);
    announcer.textContent = `${task.key} moved to ${STATUS_LABELS[status]}, ${at + 1} of ${column2.length}.`;
    return true;
  }

  /** Puts focus on another card with a plain arrow key. */
  function step(task: Task, key: string): boolean {
    const columns = shownColumns(laneFor(task));
    const index = columns[task.status].findIndex((t) => t.id === task.id);
    const column = TASK_STATUSES.indexOf(task.status);
    let target: Task | undefined;
    if (key === 'ArrowUp') target = columns[task.status][index - 1];
    else if (key === 'ArrowDown') target = columns[task.status][index + 1];
    else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      // The nearest card in the next column that has any.
      const delta = key === 'ArrowLeft' ? -1 : 1;
      for (let c = column + delta; !target && TASK_STATUSES[c]; c += delta) {
        const cards = columns[TASK_STATUSES[c] as TaskStatus];
        target = cards[Math.min(index, cards.length - 1)];
      }
    } else return false;
    // Nothing there: let the key scroll the page as usual.
    if (!target) return false;
    focusKey(`${target.id}:open`);
    return true;
  }

  /** Sends a change of fields; the answer settles it. */
  function setFields(
    task: Task,
    fields: {
      priority?: TaskPriority;
      dueDate?: string | null;
      kind?: TaskKind;
      parentId?: string | null;
      projectId?: string | null;
    },
    onDone?: () => void,
  ): void {
    changes += 1;
    if (isFiltered(filters)) pinned.add(task.id);
    api.call('tasks.setFields', { id: task.id, ...fields }).then(
      (changed) => {
        onDone?.();
        mergeFields(changed);
        // Tasks inside it moved along, and its parent may have changed.
        if (changed.projectId !== task.projectId) {
          if (project !== undefined && changed.projectId !== project) {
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

  /** Stores the due date typed for `id`, if it is a whole new one. */
  function commitDue(id: string, final: boolean): void {
    clearTimeout(dueTimers.get(id));
    dueTimers.delete(id);
    const typed = dueTyping.get(id);
    const task = tasks.find((t) => t.id === id);
    if (typed === undefined || !task) return;
    // A year still being typed (0002, 0020...) is not a date anyone means.
    if (typed && !/^(19|2\d)\d\d-/.test(typed)) {
      // Left half-typed: the field goes back to the stored date.
      if (final) dueTyping.delete(id);
      return;
    }
    const dueDate = typed || null;
    if (dueDate === task.dueDate) {
      dueTyping.delete(id);
      return;
    }
    setFields(task, { dueDate }, () => {
      if (dueTyping.get(id) === typed) dueTyping.delete(id);
    });
  }

  /** Priority, due date and labels controls for a task. */
  function fieldControls(task: Task, prefix: string) {
    const priority = fillSelect(
      document.createElement('select'),
      TASK_PRIORITIES,
      PRIORITY_LABELS,
    );
    priority.className = 'task-priority';
    priority.value = task.priority;
    priority.dataset.priority = task.priority;
    priority.dataset.focusKey = `${prefix}:priority`;
    priority.setAttribute('aria-label', `${task.key} priority`);
    priority.addEventListener('change', () => {
      priority.dataset.priority = priority.value;
      setFields(task, { priority: priority.value as TaskPriority });
    });

    const due = document.createElement('input');
    due.type = 'date';
    due.className = 'task-due';
    due.value = dueTyping.get(task.id) ?? task.dueDate ?? '';
    due.dataset.focusKey = `${prefix}:due`;
    const when = task.dueDate ? dueText(task.dueDate, today()) : undefined;
    due.setAttribute(
      'aria-label',
      `${task.key} due date${when ? `, ${when}` : ''}${
        isOverdue(task, today()) ? ', overdue' : ''
      }`,
    );
    if (when) due.title = `Due ${when}`;
    if (isOverdue(task, today())) due.dataset.overdue = 'true';
    due.addEventListener('input', () => dueTyping.set(task.id, due.value));
    // A picked date also lands while the field keeps focus; typed digits
    // fire this on every valid step, so wait a moment for the next one.
    due.addEventListener('change', () => {
      dueTyping.set(task.id, due.value);
      clearTimeout(dueTimers.get(task.id));
      dueTimers.set(
        task.id,
        setTimeout(() => commitDue(task.id, false), 800),
      );
    });
    const leave = () => {
      dueTyping.set(task.id, due.value);
      commitDue(task.id, true);
      if (!dueTyping.has(task.id) && due.value !== (task.dueDate ?? '')) {
        due.value = task.dueDate ?? '';
      }
    };
    due.addEventListener('blur', () => {
      if (due.isConnected) leave();
    });
    due.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        leave();
      }
      if (event.key === 'Escape' && dueTyping.has(task.id)) {
        // The first Escape undoes the typing; the next one may go back.
        event.preventDefault();
        event.stopPropagation();
        clearTimeout(dueTimers.get(task.id));
        dueTyping.delete(task.id);
        due.value = task.dueDate ?? '';
      }
    });

    const byId = new Map(labels.map((label) => [label.id, label]));
    const own = task.labels
      .map((id) => byId.get(id))
      .filter((label): label is TaskLabel => label !== undefined);
    const labelButton = document.createElement('button');
    labelButton.type = 'button';
    labelButton.className = 'task-labels';
    labelButton.dataset.focusKey = `${prefix}:labels`;
    labelButton.setAttribute('aria-haspopup', 'dialog');
    labelButton.setAttribute(
      'aria-label',
      own.length > 0
        ? `${task.key} labels: ${own.map((l) => l.name).join(', ')}. Change labels`
        : `Add labels to ${task.key}`,
    );
    if (own.length > 0) labelButton.append(...own.map(labelChip));
    else {
      labelButton.textContent = '+ Label';
      labelButton.dataset.empty = 'true';
    }
    labelButton.addEventListener('click', () => {
      if (picker.openId === task.id) picker.close();
      else picker.open(task.id, labelButton);
    });
    return { priority, due, labelButton };
  }

  function focusKey(key: string): void {
    root
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)
      ?.focus();
  }

  function setLayout(value: TasksLayout): void {
    if (layout === value) return;
    layout = value;
    try {
      storage.setItem(LAYOUT_KEY, value);
    } catch {
      // Not remembered, but the switch still works.
    }
    render();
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
        onTasksChanged?.();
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
        descriptions.forget(task.id);
        onTasksChanged?.();
        // Keep keyboard users in place: the next row, else the one before.
        const column = shownColumns(laneFor(task))[task.status];
        const at = column.findIndex((t) => t.id === task.id);
        const neighbour = column[at + 1] ?? column[at - 1];
        // Its tasks move to the top, as the host does.
        tasks = tasks
          .filter((t) => t.id !== task.id)
          .map((t) => (t.parentId === task.id ? { ...t, parentId: null } : t));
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

  let mentionsSequence = 0;

  /** Fetches and shows the pages that mention the open task. */
  async function loadMentions(): Promise<void> {
    const sequence = ++mentionsSequence;
    const id = openId;
    if (!id) return showMentions([]);
    let pages: PageRef[];
    try {
      pages = await api.call('tasks.mentions', { id });
    } catch {
      // The host went away: keep what is shown; reconnecting refreshes it.
      return;
    }
    if (sequence !== mentionsSequence || openId !== id) return;
    showMentions(pages);
  }

  function showMentions(pages: readonly PageRef[]): void {
    mentions.hidden = pages.length === 0;
    mentionsList.replaceChildren(
      ...pages.map(({ id, title }) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = title || 'Untitled';
        button.addEventListener('click', () => openPage(id));
        item.append(button);
        return item;
      }),
    );
  }

  /** Shows a task's title, status and description in place of the list. */
  async function openTask(id: string): Promise<void> {
    openId = id;
    listPane.hidden = true;
    detail.hidden = false;
    picker.close(false);
    renderDetail();
    renderDetailFields();
    starButton?.show(id);
    onTaskShown?.(id);
    // Whatever another task showed goes at once; this one's list follows.
    showMentions([]);
    run(loadMentions());
    try {
      await descriptions.open(id);
    } catch (error) {
      if (openId === id) closeTask();
      throw error;
    }
    if (openId === id && descriptions.openId === id) descriptions.focus();
  }

  /** Back to the list. The description is saved on its way out. */
  function closeTask(): void {
    const was = openId;
    // Escape hides the title before its blur runs: store what was typed now.
    if (was && document.activeElement === detailTitle) {
      typing.set(was, detailTitle.value);
      commitTitle(was);
    }
    openId = undefined;
    picker.close(false);
    mentionsSequence += 1;
    showMentions([]);
    detail.hidden = true;
    listPane.hidden = false;
    starButton?.show(undefined);
    onTaskShown?.(undefined);
    run(descriptions.close());
    const row = was
      ? root.querySelector<HTMLElement>(
          `[data-focus-key="${CSS.escape(`${was}:open`)}"]`,
        )
      : undefined;
    (row ?? add).focus();
  }

  back.addEventListener('click', closeTask);
  detail.addEventListener('keydown', (event) => {
    // Escape in the title or status goes back; in the text it stays put.
    if (event.key === 'Escape' && !editorHost.contains(event.target as Node)) {
      event.preventDefault();
      closeTask();
    }
  });
  detailTitle.addEventListener('input', () => {
    if (openId) typing.set(openId, detailTitle.value);
  });
  detailTitle.addEventListener('blur', () => {
    if (!openId) return;
    typing.set(openId, detailTitle.value);
    commitTitle(openId);
  });
  detailTitle.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      descriptions.focus();
    }
  });
  detailStatus.addEventListener('change', () => {
    const task = tasks.find((t) => t.id === openId);
    if (task) move(task.id, detailStatus.value as TaskStatus);
  });

  function renderDetail(): void {
    if (!openId) return;
    const task = tasks.find((t) => t.id === openId);
    if (!task) return;
    detailKey.textContent = task.key;
    detailTitle.setAttribute('aria-label', `${task.key} title`);
    detailStatus.setAttribute('aria-label', `${task.key} status`);
    // Never overwrite what the user is typing.
    if (document.activeElement !== detailTitle) {
      detailTitle.value = typing.get(task.id) ?? task.title;
    }
    detailStatus.value = task.status;
  }

  /** The open task's priority, due date and labels, each with a name. */
  function renderDetailFields(): void {
    const task = openId ? tasks.find((t) => t.id === openId) : undefined;
    if (!task) {
      detailFields.replaceChildren();
      return;
    }
    const { priority, due, labelButton } = fieldControls(task, 'detail');
    const named = (text: string, control: HTMLElement) => {
      const label = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = text;
      label.append(name, control);
      return label;
    };
    const labelsField = document.createElement('div');
    labelsField.className = 'task-labels-field';
    const labelsName = document.createElement('span');
    labelsName.textContent = 'Labels';
    labelsField.append(labelsName, labelButton);
    const { kind, parent } = treeControls(task, 'detail');
    detailFields.replaceChildren(
      named('Project', projectSelect(task)),
      named('Type', kind),
      named('Parent', parent),
      named('Priority', priority),
      named('Due', due),
      labelsField,
    );
    renderSubtasks(task);
  }

  /**
   * The project a task is in. Moving one with a parent in another project
   * takes it out of that parent; a subtask follows its parent instead.
   */
  function projectSelect(task: Task): HTMLSelectElement {
    const select = document.createElement('select');
    select.className = 'task-project-select';
    select.dataset.focusKey = 'detail:project';
    select.setAttribute('aria-label', `${task.key} project`);
    const options: [string, string][] = [
      ['', 'No project'],
      ...projects().map((p): [string, string] => [
        p.id,
        `${p.icon ? `${p.icon} ` : ''}${p.name}`,
      ]),
    ];
    if (task.projectId && !options.some(([id]) => id === task.projectId)) {
      options.push([task.projectId, 'Project']);
    }
    select.replaceChildren(
      ...options.map(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        return option;
      }),
    );
    select.value = task.projectId ?? '';
    select.addEventListener('change', () =>
      setFields(task, { projectId: select.value || null }),
    );
    return select;
  }

  /** A task's type (task or epic) and the epic or task it is in. */
  function treeControls(task: Task, prefix: string, lazy = false) {
    const kind = document.createElement('select');
    kind.className = 'task-kind-select';
    kind.dataset.focusKey = `${prefix}:kind`;
    kind.setAttribute('aria-label', `${task.key} type`);
    for (const [value, text] of [
      ['task', 'Task'],
      ['epic', 'Epic'],
    ] as const) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      // A kind the hierarchy refuses is shown but cannot be picked. An
      // epic leaves its parent, so only a task can be refused.
      const problem =
        value === task.kind
          ? undefined
          : placementProblem(tasks, task.id, {
              kind: value,
              parentId: value === 'epic' ? null : task.parentId,
            });
      if (problem) {
        option.disabled = true;
        option.title = problem;
      }
      kind.append(option);
    }
    kind.value = task.kind;
    kind.addEventListener('change', () => {
      const next = kind.value as TaskKind;
      // An epic sits at the top, so it leaves its parent.
      setFields(task, {
        kind: next,
        ...(next === 'epic' && task.parentId ? { parentId: null } : {}),
      });
    });

    const parent = document.createElement('select');
    parent.className = 'task-parent-select';
    parent.dataset.focusKey = `${prefix}:parent`;
    parent.setAttribute('aria-label', `${task.key} parent`);
    const none = document.createElement('option');
    none.value = '';
    none.textContent =
      task.kind === 'epic' ? 'None (epics stay at the top)' : 'None';
    const current = tasks.find((t) => t.id === task.parentId);
    const fill = (all: boolean) => {
      // Every option costs a check of the whole tree, so many rows list
      // only the current parent until the menu is used.
      const options = all ? parentOptions(scoped(), task.id, task.kind) : [];
      if (current && !options.includes(current)) options.unshift(current);
      parent.replaceChildren(
        none,
        ...options.map((option) => {
          const element = document.createElement('option');
          element.value = option.id;
          element.textContent = `${option.kind === 'epic' ? 'Epic ' : ''}${option.key} ${option.title || 'Untitled'}`;
          return element;
        }),
      );
      parent.value = task.parentId ?? '';
    };
    fill(!lazy);
    if (lazy) {
      let filled = false;
      const fillAll = () => {
        if (filled) return;
        filled = true;
        fill(true);
      };
      parent.addEventListener('focus', fillAll);
      parent.addEventListener('pointerdown', fillAll);
    }
    parent.disabled = task.kind === 'epic';
    parent.addEventListener('change', () =>
      setFields(task, { parentId: parent.value || null }),
    );
    return { kind, parent };
  }

  /** True when a new task could go inside `task`. */
  function canHoldTasks(task: Task): boolean {
    const probe = '00000000-0000-4000-8000-000000000000';
    return (
      placementProblem(
        [...tasks, { id: probe, key: 'T-0', kind: 'task', parentId: null }],
        probe,
        { kind: 'task', parentId: task.id },
      ) === undefined
    );
  }

  /** The tasks inside the open one, their progress and the field to add more. */
  function renderSubtasks(task: Task): void {
    // In the order they were added, so a ticked one stays under the pointer.
    const number = (t: Task) => Number(t.key.slice(2));
    const children = childrenOf(tasks, task.id).sort(
      (a, b) => number(a) - number(b),
    );
    const { done, total } = progressOf(tasks, task.id);
    const holds = canHoldTasks(task);
    subtasks.hidden = total === 0 && !holds;
    const noun = task.kind === 'epic' ? 'Tasks' : 'Subtasks';
    subtasksLabel.textContent =
      total > 0 ? `${noun} (${done} of ${total} done)` : noun;
    subtasksProgress.hidden = total === 0;
    subtasksProgress.max = Math.max(total, 1);
    subtasksProgress.value = done;
    subtasksProgress.setAttribute(
      'aria-label',
      `${done} of ${total} ${noun.toLowerCase()} done`,
    );
    addSubtask.hidden = !holds;
    addSubtask.placeholder =
      task.kind === 'epic'
        ? 'Add a task to this epic and press Enter'
        : 'Add a subtask and press Enter';
    addSubtask.setAttribute(
      'aria-label',
      task.kind === 'epic'
        ? `New task in ${task.key}`
        : `New subtask of ${task.key}`,
    );
    subtasksList.replaceChildren(
      ...children.map((child) => {
        const item = document.createElement('li');
        item.dataset.status = child.status;
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = child.status === 'done';
        box.dataset.focusKey = `sub:${child.id}:done`;
        box.setAttribute(
          'aria-label',
          child.status === 'done'
            ? `Reopen ${child.key}`
            : `Finish ${child.key}`,
        );
        box.addEventListener('change', () =>
          move(child.id, box.checked ? 'done' : 'todo'),
        );
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'task-subtask-open';
        open.dataset.focusKey = `sub:${child.id}:open`;
        const key = document.createElement('span');
        key.className = 'task-key';
        key.textContent = child.key;
        const title = document.createElement('span');
        title.textContent = child.title || 'Untitled';
        open.append(key, title);
        open.addEventListener('click', () => run(openTask(child.id)));
        item.append(box, open, ...treeBadges(child, false));
        if (child.status !== 'done') {
          const status = document.createElement('span');
          status.className = 'task-subtask-status';
          status.textContent = STATUS_LABELS[child.status];
          item.append(status);
        }
        return item;
      }),
    );
  }

  /**
   * Small marks for a task in a list or on a card: Epic, the parent it sits
   * in (a button that opens it) and how many of its own tasks are done.
   */
  function treeBadges(task: Task, withParent = true): HTMLElement[] {
    const marks: HTMLElement[] = [];
    if (task.kind === 'epic') {
      const badge = document.createElement('span');
      badge.className = 'task-kind';
      badge.textContent = 'Epic';
      marks.push(badge);
    }
    const parent = task.parentId
      ? tasks.find((t) => t.id === task.parentId)
      : undefined;
    // A grouped board already shows the epic as the row.
    if (parent && withParent && !(grouped() && parent.kind === 'epic')) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'task-parent';
      chip.dataset.kind = parent.kind;
      chip.dataset.focusKey = `${task.id}:parent`;
      chip.textContent = `${parent.key} ${parent.title || 'Untitled'}`;
      chip.title = `In ${parent.kind === 'epic' ? 'epic ' : ''}${parent.key}`;
      chip.setAttribute(
        'aria-label',
        `In ${parent.kind === 'epic' ? 'epic ' : ''}${parent.key} ${parent.title || 'Untitled'}. Open it`,
      );
      chip.addEventListener('click', () => run(openTask(parent.id)));
      marks.push(chip);
    }
    const { done, total } = progressOf(tasks, task.id);
    if (total > 0) marks.push(progressMark(done, total, task.kind));
    return marks;
  }

  /** `3/5` with a small bar, read out as "3 of 5 subtasks done". */
  function progressMark(done: number, total: number, kind: TaskKind) {
    const mark = document.createElement('span');
    mark.className = 'task-progress';
    if (done === total) mark.dataset.complete = 'true';
    const words = `${done} of ${total} ${kind === 'epic' ? 'tasks' : 'subtasks'} done`;
    mark.title = words;
    const bar = document.createElement('progress');
    bar.className = 'task-progress-bar';
    bar.max = total;
    bar.value = done;
    bar.setAttribute('aria-hidden', 'true');
    const count = document.createElement('span');
    count.textContent = `${done}/${total}`;
    count.setAttribute('aria-hidden', 'true');
    const spoken = document.createElement('span');
    spoken.className = 'visually-hidden';
    spoken.textContent = words;
    mark.append(bar, count, spoken);
    return mark;
  }

  function render(): void {
    onTasks(tasks);
    if (held()) {
      renderLater = true;
      return;
    }
    renderLater = false;
    if (openId && !tasks.some((task) => task.id === openId)) {
      // Deleted elsewhere: there is nothing left to save its text to.
      descriptions.forget(openId);
      closeTask();
    }
    renderDetail();
    // Keep the caret where it was if the user is typing in a row.
    const active = document.activeElement as HTMLElement | null;
    const focus = root.contains(active) ? active?.dataset.focusKey : undefined;
    // Only text fields have a caret; a checkbox throws on setSelectionRange.
    const selection =
      active instanceof HTMLInputElement && active.selectionStart !== null
        ? [active.selectionStart, active.selectionEnd]
        : undefined;

    root.dataset.layout = layout;
    for (const button of layoutButtons) {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.layout === layout),
      );
    }
    sections.hidden = layout !== 'list';
    hint.hidden = layout !== 'board';
    board.hidden = layout !== 'board';
    tableWrap.hidden = layout !== 'table';
    renderFilters();
    const all = groupByStatus(scoped());
    const columns = shownColumns();
    sections.replaceChildren(
      ...(layout === 'list'
        ? TASK_STATUSES.map((s) => section(s, columns[s], all[s].length))
        : []),
    );
    board.classList.toggle('grouped', grouped());
    board.replaceChildren(
      ...(layout !== 'board'
        ? []
        : grouped()
          ? lanes().map(lane)
          : TASK_STATUSES.map((s) =>
              boardColumn(s, columns[s], all[s].length),
            )),
    );
    renderTable();
    renderDetailFields();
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

  /**
   * The rows of a grouped board: each epic the filters let through, in
   * board order, then `none` for tasks in no epic if any show.
   */
  function lanes(): string[] {
    const shown = visible();
    // A task the filters let through keeps its row, even when the epic
    // itself does not match them.
    const wanted = new Set(
      shown.map((t) => (t.kind === 'epic' ? t.id : laneOf(tasks, t))),
    );
    const ids = tasks
      .filter((t) => t.kind === 'epic' && wanted.has(t.id))
      .map((t) => t.id);
    if (wanted.has('none')) ids.push('none');
    return ids;
  }

  /** One row of a grouped board: the epic, its progress, and its columns. */
  function lane(id: string): HTMLElement {
    const epic = tasks.find((t) => t.id === id);
    const section = document.createElement('section');
    section.className = 'task-lane';
    section.dataset.lane = id;
    const head = document.createElement('div');
    head.className = 'task-lane-head';
    const title = document.createElement('h2');
    title.id = `lane-${id}`;
    if (epic) {
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'task-lane-open';
      open.dataset.focusKey = `${epic.id}:lane`;
      const key = document.createElement('span');
      key.className = 'task-key';
      key.textContent = epic.key;
      const name = document.createElement('span');
      name.textContent = epic.title || 'Untitled';
      open.append(key, name);
      open.addEventListener('click', () => run(openTask(epic.id)));
      title.append(open);
      head.append(title, ...treeBadges(epic));
      if (epic.status === 'done') section.dataset.done = 'true';
    } else {
      title.textContent = 'No epic';
      head.append(title);
    }
    const members = scoped().filter(
      (t) => t.kind !== 'epic' && laneOf(tasks, t) === id,
    );
    const all = groupByStatus(members);
    const columns = shownColumns(id);
    const row = document.createElement('div');
    row.className = 'task-lane-columns';
    row.append(
      ...TASK_STATUSES.map((s) =>
        boardColumn(s, columns[s], all[s].length, id),
      ),
    );
    section.setAttribute('aria-labelledby', title.id);
    section.append(head, row);
    return section;
  }

  /** A status heading: its count, and how many of them show when filtered. */
  function statusTitle(status: TaskStatus, shown: number, total: number) {
    return `${STATUS_LABELS[status]} (${
      isFiltered(filters) && total > 0 ? `${shown} of ${total}` : total
    })`;
  }

  /** The filter menus, showing the filters in use. */
  function renderFilters(): void {
    if (
      labelsLoaded &&
      filters.label !== 'any' &&
      filters.label !== 'none' &&
      !labels.some((label) => label.id === filters.label)
    ) {
      // The label is gone; so is its filter.
      filters = { ...filters, label: 'any' };
      saveFilters();
    }
    priorityFilter.value = filters.priority;
    dueFilter.value = filters.due;
    sortSelect.value = filters.sort;
    const options: [string, string][] = [
      ['any', 'Any label'],
      ['none', 'No labels'],
      ...labels.map((label): [string, string] => [label.id, label.name]),
    ];
    // Until the labels load, keep a stored label so the filter survives.
    if (!options.some(([value]) => value === filters.label)) {
      options.push([filters.label, 'Label']);
    }
    labelFilter.replaceChildren(
      ...options.map(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        return option;
      }),
    );
    labelFilter.value = filters.label;
    if (
      tasksLoaded &&
      filters.epic !== 'any' &&
      filters.epic !== 'none' &&
      !tasks.some((t) => t.id === filters.epic && t.kind === 'epic')
    ) {
      // The epic is gone, or no longer one; so is its filter.
      filters = { ...filters, epic: 'any' };
      saveFilters();
    }
    const epics: [string, string][] = [
      ['any', 'Any epic'],
      ['none', 'No epic'],
      ...scoped()
        .filter((t) => t.kind === 'epic')
        .map((t): [string, string] => [
          t.id,
          `${t.key} ${t.title || 'Untitled'}`,
        ]),
    ];
    if (!epics.some(([value]) => value === filters.epic)) {
      epics.push([filters.epic, 'Epic']);
    }
    epicFilter.replaceChildren(
      ...epics.map(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        return option;
      }),
    );
    epicFilter.value = filters.epic;
    groupSelect.value = filters.group;
    groupSelect.hidden = layout !== 'board';
    // The table sorts by its headers instead.
    sortSelect.hidden = layout === 'table';
    columnsMenu.hidden = layout !== 'table';
    if (columnsMenu.hidden) columnsMenu.open = false;
    clearFilters.hidden = !isFiltered(filters);
    const shown = visible().length;
    filterSummary.textContent = isFiltered(filters)
      ? `Showing ${shown} of ${tasks.length} tasks`
      : '';
  }

  function saveTable(): void {
    try {
      storage.setItem(TABLE_KEY, JSON.stringify(table));
    } catch {
      // Not remembered, but the table still changes.
    }
  }

  function setTable(next: TableSettings): void {
    if (next === table) return;
    table = next;
    saveTable();
    render();
  }

  /** The table's header, rows and column menu, when the table shows. */
  function renderTable(): void {
    if (layout !== 'table') {
      tableHead.replaceChildren();
      tableBody.replaceChildren();
      return;
    }
    const columns = tableColumns(table);
    const head = document.createElement('tr');
    head.append(...columns.map(header));
    tableHead.replaceChildren(head);
    const rows = sortTable(visible(), table.sort, tasks, labels);
    tableBody.replaceChildren(...rows.map((task) => tableRow(task, columns)));
    tableEmpty.hidden = rows.length > 0;
    tableEmpty.textContent =
      tasks.length === 0
        ? 'No tasks yet. Add one above.'
        : 'No tasks match the filters.';
    renderColumnsMenu();
  }

  /** A column heading: a button that sorts by it, and moves it with Alt. */
  function header(column: TableColumn): HTMLTableCellElement {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.dataset.column = column;
    const sorted =
      table.sort?.column === column ? table.sort.direction : undefined;
    cell.setAttribute(
      'aria-sort',
      sorted === 'asc'
        ? 'ascending'
        : sorted === 'desc'
          ? 'descending'
          : 'none',
    );
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'task-table-sort';
    button.dataset.focusKey = `column:${column}`;
    button.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight');
    button.title = 'Sort by this column. Alt and an arrow key move it.';
    const name = document.createElement('span');
    name.textContent = COLUMN_LABELS[column];
    const arrow = document.createElement('span');
    arrow.className = 'task-table-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = sorted === 'asc' ? '▲' : sorted === 'desc' ? '▼' : '';
    button.append(name, arrow);
    button.addEventListener('click', () => {
      const sort = nextSort(table.sort, column);
      const next: TableSettings = { ...table };
      if (sort) next.sort = sort;
      else delete next.sort;
      setTable(next);
      announcer.textContent = sort
        ? `Sorted by ${COLUMN_LABELS[column].toLowerCase()}, ${sort.direction === 'asc' ? 'ascending' : 'descending'}.`
        : 'Back to board order.';
    });
    button.addEventListener('keydown', (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = moveShownColumn(
        table,
        column,
        event.key === 'ArrowLeft' ? -1 : 1,
      );
      if (next === table) return;
      setTable(next);
      const shown = tableColumns(table);
      announcer.textContent = `${COLUMN_LABELS[column]} moved to column ${shown.indexOf(column) + 1} of ${shown.length}.`;
    });
    cell.append(button);
    return cell;
  }

  /** One task as a table row, every field edited in its own cell. */
  function tableRow(task: Task, columns: TableColumn[]): HTMLTableRowElement {
    const tr = document.createElement('tr');
    tr.dataset.id = task.id;
    tr.dataset.status = task.status;
    let fields: ReturnType<typeof fieldControls> | undefined;
    const field = () => (fields ??= fieldControls(task, task.id));
    let tree: ReturnType<typeof treeControls> | undefined;
    const treeField = () =>
      (tree ??= treeControls(task, `table:${task.id}`, true));
    const content: Record<TableColumn, () => Node | undefined> = {
      key: () => {
        const key = document.createElement('button');
        key.type = 'button';
        key.className = 'task-key task-open';
        key.textContent = task.key;
        key.title = 'Open task';
        key.dataset.focusKey = `${task.id}:open`;
        key.setAttribute('aria-label', `Open ${task.key}`);
        key.addEventListener('click', () => run(openTask(task.id)));
        return key;
      },
      title: () => titleInput(task),
      status: () => rowStatus(task),
      priority: () => field().priority,
      due: () => field().due,
      labels: () => field().labelButton,
      type: () => treeField().kind,
      parent: () => treeField().parent,
      progress: () => {
        const { done, total } = progressOf(tasks, task.id);
        return total > 0 ? progressMark(done, total, task.kind) : undefined;
      },
      created: () => {
        const time = document.createElement('time');
        time.dateTime = task.createdAt;
        time.textContent = new Date(task.createdAt).toLocaleDateString(
          undefined,
          { day: 'numeric', month: 'short', year: 'numeric' },
        );
        return time;
      },
    };
    tr.append(
      ...columns.map((column) => {
        const cell = document.createElement(column === 'key' ? 'th' : 'td');
        if (cell instanceof HTMLTableCellElement && column === 'key') {
          cell.scope = 'row';
        }
        cell.dataset.column = column;
        const node = content[column]();
        if (node) cell.append(node);
        return cell;
      }),
    );
    return tr;
  }

  /** A row per column: show or hide it, and move it up or down. */
  function renderColumnsMenu(): void {
    const order = table.order;
    const shown = tableColumns(table);
    columnsList.replaceChildren(
      ...order.map((column) => {
        const item = document.createElement('li');
        item.dataset.column = column;
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = !table.hidden.includes(column);
        box.disabled = FIXED_COLUMNS.includes(column);
        box.dataset.focusKey = `columns:${column}:show`;
        box.addEventListener('change', () => {
          setTable(setHidden(table, column, !box.checked));
          announcer.textContent = `${COLUMN_LABELS[column]} ${box.checked ? 'shown' : 'hidden'}.`;
        });
        label.append(box, ` ${COLUMN_LABELS[column]}`);
        item.append(label);
        const at = shown.indexOf(column);
        for (const [delta, text, word] of [
          [-1, '↑', 'up'],
          [1, '↓', 'down'],
        ] as const) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'icon';
          button.textContent = text;
          button.dataset.focusKey = `columns:${column}:${word}`;
          button.setAttribute(
            'aria-label',
            `Move ${COLUMN_LABELS[column]} ${word}`,
          );
          // Only shown columns move; there must be one to pass.
          button.disabled = at < 0 || !shown[at + delta];
          button.addEventListener('click', () => {
            setTable(moveShownColumn(table, column, delta));
            const now = tableColumns(table);
            announcer.textContent = `${COLUMN_LABELS[column]} moved to column ${now.indexOf(column) + 1} of ${now.length}.`;
            // At either end the button goes; stay in the same row.
            const same = root.querySelector<HTMLButtonElement>(
              `[data-focus-key="${CSS.escape(`columns:${column}:${word}`)}"]`,
            );
            if (!same || same.disabled) focusKey(`columns:${column}:show`);
          });
          item.append(button);
        }
        return item;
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
    title.textContent = statusTitle(status, rows.length, total);
    const list = document.createElement('ul');
    list.setAttribute('aria-labelledby', title.id);
    list.append(...rows.map(row));
    section.append(title, list);
    return section;
  }

  /**
   * One status column of the board, or of one row of a grouped board. Cards
   * only move within their row there: the row comes from the epic.
   */
  function boardColumn(
    status: TaskStatus,
    cards: Task[],
    total: number,
    lane?: string,
  ): HTMLElement {
    const column = document.createElement('section');
    column.className = 'task-column';
    column.dataset.status = status;
    const title = document.createElement(lane === undefined ? 'h2' : 'h3');
    title.id =
      lane === undefined ? `board-${status}` : `board-${lane}-${status}`;
    /** The dragged card belongs in this column's row. */
    const accepts = () => {
      if (lane === undefined) return true;
      const task = tasks.find((t) => t.id === dragging);
      return task !== undefined && laneOf(tasks, task) === lane;
    };
    title.textContent = statusTitle(status, cards.length, total);
    const list = document.createElement('ul');
    list.setAttribute('aria-labelledby', title.id);
    list.append(...cards.map(card));
    column.append(title, list);

    const marker = document.createElement('li');
    marker.className = 'drop-marker';
    marker.setAttribute('aria-hidden', 'true');
    /** Where the dragged card would land at height `y`. */
    const indexAt = (y: number) => {
      const others = [
        ...list.querySelectorAll<HTMLElement>('li.task-card'),
      ].filter((li) => li.dataset.id !== dragging);
      const index = dropIndex(
        others.map((li) => {
          const box = li.getBoundingClientRect();
          return box.top + box.height / 2;
        }),
        y,
      );
      return { index, before: others[index] };
    };
    column.addEventListener('dragover', (event) => {
      if (!dragging || !accepts()) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      for (const other of root.querySelectorAll('.drop-marker')) {
        if (other !== marker) other.remove();
      }
      const { before } = indexAt(event.clientY);
      if (before) list.insertBefore(marker, before);
      else list.append(marker);
    });
    column.addEventListener('dragleave', (event) => {
      // Crossing into a card inside the column keeps the marker.
      const to = event.relatedTarget as Node | null;
      if (to && !column.contains(to)) marker.remove();
    });
    column.addEventListener('drop', (event) => {
      if (!dragging || !accepts()) return;
      event.preventDefault();
      const id = dragging;
      // The cards on screen may be older than `tasks` (redraws wait for the
      // drop), so land before the card the marker showed, wherever it is now.
      const beforeId = indexAt(event.clientY).before?.dataset.id;
      endDrag();
      const others = groupByStatus(tasks)[status].filter((t) => t.id !== id);
      const at = others.findIndex((t) => t.id === beforeId);
      // Below the last card shown, not below every hidden one too.
      const shownHere = shownColumns(lane)[status];
      const last = shownHere.filter((t) => t.id !== id).at(-1);
      const end = last ? others.indexOf(last) + 1 : others.length;
      // A sorted column has no order of its own: the card only changes status.
      if (filters.sort !== 'manual') move(id, status);
      else move(id, status, at < 0 ? end : at);
    });
    return column;
  }

  /** Ends a drag and draws anything that changed while it went on. */
  function endDrag(): void {
    dragging = undefined;
    for (const marker of root.querySelectorAll('.drop-marker')) marker.remove();
    for (const li of root.querySelectorAll('.task-card.dragging')) {
      li.classList.remove('dragging');
    }
    if (renderLater) render();
  }

  function card(task: Task): HTMLLIElement {
    const item = document.createElement('li');
    item.className = 'task-card';
    item.dataset.id = task.id;
    item.draggable = true;
    item.addEventListener('dragstart', (event) => {
      dragging = task.id;
      item.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', `${task.key} ${task.title}`);
      }
    });
    item.addEventListener('dragend', () => {
      if (dragging) endDrag();
    });

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'task-card-open';
    open.dataset.focusKey = `${task.id}:open`;
    open.setAttribute('aria-describedby', hint.id);
    open.setAttribute(
      'aria-keyshortcuts',
      'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight',
    );
    const key = document.createElement('span');
    key.className = 'task-key';
    key.textContent = task.key;
    const title = document.createElement('span');
    title.className = 'task-card-title';
    title.textContent = typing.get(task.id) ?? task.title;
    if (!title.textContent) {
      title.textContent = 'Untitled';
      title.dataset.empty = 'true';
    }
    open.append(key, title);
    open.addEventListener('click', () => run(openTask(task.id)));
    open.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      const handled = event.altKey
        ? nudge(task, event.key)
        : step(task, event.key);
      if (handled) event.preventDefault();
    });

    const { priority, due, labelButton } = fieldControls(task, task.id);
    const fields = document.createElement('div');
    fields.className = 'task-fields task-card-fields';
    fields.append(priority, due, labelButton);
    const marks = treeBadges(task);
    if (marks.length > 0) {
      const tree = document.createElement('div');
      tree.className = 'task-card-tree';
      tree.append(...marks);
      item.append(open, tree, fields);
    } else item.append(open, fields);
    return item;
  }

  /** A task's title, edited in place and stored when the field is left. */
  function titleInput(task: Task): HTMLInputElement {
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
    return title;
  }

  /** A menu that moves a task to another status. */
  function rowStatus(task: Task): HTMLSelectElement {
    const status = statusSelect();
    status.className = 'task-status-select';
    status.value = task.status;
    status.dataset.focusKey = `${task.id}:status`;
    status.setAttribute('aria-label', `${task.key} status`);
    status.addEventListener('change', () =>
      move(task.id, status.value as TaskStatus),
    );
    return status;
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
      move(task.id, done.checked ? 'done' : 'todo'),
    );

    const key = document.createElement('button');
    key.type = 'button';
    key.className = 'task-key task-open';
    key.textContent = task.key;
    key.title = 'Open task';
    key.dataset.focusKey = `${task.id}:open`;
    key.setAttribute('aria-label', `Open ${task.key}`);
    key.addEventListener('click', () => run(openTask(task.id)));

    const title = titleInput(task);
    const status = rowStatus(task);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon';
    del.textContent = '×';
    del.dataset.focusKey = `${task.id}:delete`;
    del.setAttribute('aria-label', `Delete ${task.key}`);
    del.addEventListener('click', () => remove(del, task));

    const { priority, due, labelButton } = fieldControls(task, task.id);
    // The title, with the Epic badge, parent and progress under it.
    const main = document.createElement('div');
    main.className = 'task-main';
    main.append(title);
    const marks = treeBadges(task);
    if (marks.length > 0) {
      const tree = document.createElement('div');
      tree.className = 'task-tree';
      tree.append(...marks);
      main.append(tree);
    }
    item.append(done, key, main, labelButton, priority, due, status, del);
    return item;
  }

  return {
    async show(taskId) {
      stray();
      root.hidden = false;
      await refresh();
      if (taskId && tasks.some((task) => task.id === taskId)) {
        await openTask(taskId);
      } else if (!openId) {
        add.focus();
      } else {
        onTaskShown?.(openId);
      }
    },
    hide() {
      root.hidden = true;
      // A question about subtasks has nothing to come back to.
      confirm.cancel();
      if (openId) closeTask();
    },
    get visible() {
      return !root.hidden;
    },
    async refresh() {
      await refresh();
      if (openId) await loadMentions();
    },
    saveNow: () => descriptions.saveNow(),
    catchUp: () => descriptions.catchUp(),
    setProject(id) {
      if (id === project) return;
      project = id;
      // Pinned tasks belong to the filters of the project left behind.
      pinned.clear();
      if (openId && project !== undefined) {
        const open = tasks.find((t) => t.id === openId);
        if (open && open.projectId !== project) closeTask();
      }
      if (!root.hidden) render();
    },
  };
}

function statusSelect(): HTMLSelectElement {
  const select = document.createElement('select');
  for (const value of TASK_STATUSES) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = STATUS_LABELS[value];
    select.append(option);
  }
  return select;
}
