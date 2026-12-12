import {
  currentSprint,
  TASK_STATUSES,
  type CustomField,
  type Property,
  type PropertyValue,
  type Project,
  type Sprint,
  type SubtasksOnDone,
  type Task,
  type TaskKind,
  type TaskLabel,
  type TaskPriority,
  type TaskRepeat,
  type TaskStatus,
  type TasksLayout,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import {
  filterTasks,
  FILTERS_KEY,
  isFiltered,
  laneOf,
  sortTasks,
  type TaskFilters,
} from './task-fields.ts';
import { followList, withRows, type ListFollower } from '../list-changes.ts';
import { boardOrder, groupByStatus } from './task-moves.ts';
import type { TableSettings } from './table-settings.ts';
import { didAction } from '../tips/actions.ts';
import type { Asked, LatestAnswer } from '../latest-answer.ts';
import { outsideArchived } from '../archived-projects.ts';

export const LAYOUT_KEY = 'ariadne.tasks.layout';

/** Where focus goes in a task that opens, other than its description. */
export type TaskFocus = 'title' | 'comment';

/** Fields `tasks.setFields` changes. */
export interface TaskFieldChange {
  priority?: TaskPriority;
  dueDate?: string | null;
  kind?: TaskKind;
  parentId?: string | null;
  projectId?: string | null;
  sprintId?: string | null;
  /** Its labels' ids, all of them. */
  labels?: string[];
  /** Property values by property id; null clears one. */
  fieldValues?: Record<string, PropertyValue | null>;
  /** How it repeats once done; null stops it. */
  repeat?: TaskRepeat | null;
  /** When to remind the user, an ISO time; null clears it. */
  remindAt?: string | null;
}

/**
 * What the parts of the task view (list, board, table, calendar, filters,
 * open task) share: the tasks, the choices the user made, and the view's
 * actions. The view owns it; the parts read and change it in place.
 */
export interface TasksContext {
  readonly root: HTMLElement;
  readonly api: Pick<
    AriadneBridge,
    'call' | 'onHostEvent' | 'openWebLink' | 'openExternal'
  >;
  readonly onError: (error: unknown) => void;
  /** Opens a page: an event's meeting note, or one that mentions a task. */
  readonly openPage: (id: string) => void;
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>;
  /** Today as `YYYY-MM-DD`. */
  readonly today: () => string;
  /** The projects a task can be moved to. */
  readonly projects: () => readonly Project[];
  /** Archived projects: their tasks show only when one is chosen. */
  readonly archivedProjects: () => readonly Project[];

  /** Every task, of every project. */
  tasks: Task[];
  labels: TaskLabel[];
  /** Every sprint, open and closed, by first day. */
  sprints: Sprint[];
  /** Every project's custom fields. */
  fields: CustomField[];
  /**
   * Every project's task properties as database properties, every type
   * (#1172): the table's columns.
   */
  properties: Property[];
  /** Labels are known; until then a stored label filter is kept as is. */
  labelsLoaded: boolean;
  /**
   * Tasks, sprints and custom fields are known; until then stored epic,
   * sprint and field filters are kept.
   */
  tasksLoaded: boolean;
  /** The project shown, or undefined for all of them. */
  project: string | undefined;
  layout: TasksLayout;
  filters: TaskFilters;
  /** The table's columns, hidden ones, widths, totals and sorts. */
  table: TableSettings;
  /**
   * The saved view shown, or undefined for the view's own settings, which
   * storage keeps for the next start.
   */
  savedView: string | undefined;
  /** The task shown in the detail pane; set before its description loads. */
  openId: string | undefined;
  /** Changes this view made: each drops it, to spot lists fetched before one. */
  readonly changes: LatestAnswer;
  /** Titles typed but not stored yet, by task id; kept over refreshed ones. */
  readonly typing: Map<string, string>;
  /**
   * Tasks created or edited since the filters last changed. They stay in
   * view even if they no longer match, so they never vanish under the user.
   */
  readonly pinned: Set<string>;
  /** The tasks selected for a change to all of them (`task-selection/`). */
  selected: ReadonlySet<string>;

  /** Reports a failed promise through `onError`. */
  run(work: Promise<unknown>): void;
  /** Says something to screen readers. */
  announce(text: string): void;
  /**
   * Keeps the layout, filters and columns after the user changed them: as
   * unsaved changes to the saved view shown, or in storage.
   */
  remember(): void;
  /** Draws the view again, unless something holds redraws back. */
  render(): void;
  /** Fetches the tasks and labels again. */
  refresh(): Promise<void>;
  /** Applies tasks the host returned after a change. */
  merge(changed: readonly Task[]): void;
  /** Applies only a task's fields (not its status) from the host. */
  mergeFields(changed: Task): void;
  /**
   * Moves a task to `index` within `status` (the end if left out). Returns
   * false when it first asks what to do with open subtasks.
   */
  move(
    id: string,
    status: TaskStatus,
    index?: number,
    subtasks?: SubtasksOnDone,
  ): boolean;
  /**
   * Sends a change of fields; the answer settles it. With `sent`, the
   * answer is taken only while `sent` is not stale, so an older answer
   * never undoes a newer change of the same field.
   */
  setFields(
    task: Task,
    fields: TaskFieldChange,
    onDone?: () => void,
    sent?: Asked,
  ): void;
  /** Shows a task in the detail pane. */
  openTask(id: string, focus?: TaskFocus): Promise<void>;
  /** Called after this view renamed or deleted a task. */
  tasksChanged(): void;
  /** Says tasks went to the trash (`text`), with an Undo for `trashed`. */
  deleted(text: string, trashed: readonly string[]): void;
  /** Brings back the last delete while its Undo shows; false if none. */
  undoDelete(): boolean;
  /** Focuses the element with this `data-focus-key`; says if it found it. */
  focusKey(key: string): boolean;
}

/** Each list's tasks by id, built the first time the list is asked. */
const indexes = new WeakMap<readonly Task[], Map<string, Task>>();

/**
 * The task of `id` in `tasks`. A table row asks for several, so the list is
 * indexed once rather than read whole for each (#799); a new list (every
 * change makes one) gets its own index.
 */
export function findTask(
  tasks: readonly Task[],
  id: string | null | undefined,
): Task | undefined {
  if (!id) return undefined;
  let index = indexes.get(tasks);
  if (!index) {
    index = new Map(tasks.map((task) => [task.id, task]));
    indexes.set(tasks, index);
  }
  return index.get(id);
}

/**
 * The tasks of the project shown, or of every project in use. `tasks` keeps
 * all of them, since moves are numbered among every task in a status, as
 * the host numbers them.
 */
export function scoped(context: TasksContext): Task[] {
  return context.project === undefined
    ? [...outsideArchived(context.tasks, context.archivedProjects())]
    : context.tasks.filter((task) => task.projectId === context.project);
}

/** The tasks the filters let through, plus pinned ones, in list order. */
export function visible(context: TasksContext): Task[] {
  const inProject = scoped(context);
  const current = currentSprint(context.sprints)?.id;
  const shown = new Set(
    filterTasks(inProject, context.filters, context.today(), current).map(
      (task) => task.id,
    ),
  );
  return inProject.filter(
    (task) => shown.has(task.id) || context.pinned.has(task.id),
  );
}

/** True when the board shows one row of columns per epic. */
export function grouped(context: TasksContext): boolean {
  return context.layout === 'board' && context.filters.group === 'epic';
}

/** The board row a task's card sits in, when the board is grouped. */
export function laneFor(context: TasksContext, task: Task): string | undefined {
  return grouped(context) ? laneOf(context.tasks, task) : undefined;
}

/**
 * The tasks each status shows: filtered, in the chosen order. On a grouped
 * board, only those in `lane`; epics are rows there, not cards.
 */
export function shownColumns(
  context: TasksContext,
  lane?: string,
): Record<TaskStatus, Task[]> {
  const columns = groupByStatus(
    lane === undefined
      ? visible(context)
      : visible(context).filter(
          (task) =>
            task.kind !== 'epic' && laneOf(context.tasks, task) === lane,
        ),
  );
  for (const status of TASK_STATUSES) {
    columns[status] = sortTasks(
      columns[status],
      context.filters.sort,
      context.fields,
    );
  }
  return columns;
}

/** A status group's count, or how many of them show when filtered: `2 of 4`. */
export function statusCount(
  context: TasksContext,
  shown: number,
  total: number,
): string {
  return isFiltered(context.filters) && total > 0
    ? `${shown} of ${total}`
    : String(total);
}

/**
 * Keeps filters that were cleaned up (a label that is gone) for the next
 * start. A saved view keeps what it saved until the user saves it again.
 */
export function saveFilters(context: TasksContext): void {
  if (context.savedView !== undefined) return;
  try {
    context.storage.setItem(FILTERS_KEY, JSON.stringify(context.filters));
  } catch {
    // Not remembered, but the filter still works.
  }
}

/** The keys that work on a task's key or card (`task-keys/`), as ARIA names them. */
export const TASK_KEYS = 'Enter J K X S P D L M';

/** The tooltip on a task's key; its other keys are in `TASK_KEYS`. */
const TASK_KEY_HINT = 'Open task (Enter)';

/**
 * Where an open task takes the focus: its title when opened from the
 * keyboard (a click with no pointer), so Escape brings the user straight
 * back (#818); its text otherwise.
 */
export const byKeyboard = (event: MouseEvent): TaskFocus | undefined =>
  event.detail === 0 ? 'title' : undefined;

/** A button with a task's key that opens it. */
export function openKeyButton(
  context: TasksContext,
  task: Task,
): HTMLButtonElement {
  const key = document.createElement('button');
  key.type = 'button';
  key.className = 'task-key task-open';
  key.textContent = task.key;
  key.title = TASK_KEY_HINT;
  key.dataset.focusKey = `${task.id}:open`;
  key.setAttribute('aria-keyshortcuts', TASK_KEYS);
  key.setAttribute('aria-label', `Open ${task.key}`);
  key.addEventListener('click', (event) =>
    context.run(context.openTask(task.id, byKeyboard(event))),
  );
  return key;
}

/**
 * Sends a change of a task's fields; the answer settles it. Under filters,
 * the task stays in view even if it no longer matches.
 */
export function sendFields(
  context: TasksContext,
  task: Task,
  fields: TaskFieldChange,
  {
    onDone,
    sent,
  }: { onDone?: (() => void) | undefined; sent?: Asked | undefined } = {},
): void {
  context.changes.drop();
  didAction('task-field-set');
  if (isFiltered(context.filters)) context.pinned.add(task.id);
  context.api.call('tasks.setFields', { id: task.id, ...fields }).then(
    (changed) => {
      onDone?.();
      if (sent?.stale()) return;
      context.mergeFields(changed);
      if (
        context.project !== undefined &&
        changed.projectId !== task.projectId &&
        changed.projectId !== context.project
      ) {
        context.announce(`${task.key} moved to another project.`);
      }
      // Tasks inside it moved along, and its parent may have changed.
      if (
        changed.projectId !== task.projectId ||
        changed.sprintId !== task.sprintId
      )
        context.run(context.refresh());
    },
    (error: unknown) => {
      onDone?.();
      context.announce(`Could not change ${task.key}.`);
      context.onError(error);
      context.run(context.refresh());
    },
  );
}

/**
 * Follows `tasks.changed` for the view: applies the tasks each burst of
 * changes touched, in board order, or lists everything again after labels,
 * sprints or fields changed or a change was missed. Waits while `busy`.
 */
export function followTasks(
  context: TasksContext,
  busy: () => boolean,
): ListFollower<Task> {
  return followList<Task>(
    (taken) => {
      if (taken.reload) context.run(context.refresh());
      // Until the first list lands, it holds these changes.
      else if (context.tasksLoaded) {
        context.tasks = withRows(context.tasks, taken.rows, boardOrder);
        for (const id of taken.rows.removed) context.typing.delete(id);
        context.render();
      }
    },
    { busy, order: boardOrder },
  );
}

/** What the view lists again on every refresh. */
type Listed = Pick<
  TasksContext,
  'tasks' | 'labels' | 'sprints' | 'fields' | 'properties'
>;

/**
 * Lists the tasks (through `follower`, which keeps changes that land
 * meanwhile) and what they refer to, again while a change of ours landed
 * during the call; undefined once `asked` is stale.
 */
export async function listAll(
  context: TasksContext,
  follower: ListFollower<Task>,
  asked: Asked,
): Promise<Listed | undefined> {
  const { api } = context;
  let listed: Listed;
  let before: Asked;
  do {
    before = context.changes.last();
    const [tasks, labels, sprints, fields, properties] = await Promise.all([
      follower.load(() => api.call('tasks.list')),
      api.call('taskLabels.list'),
      api.call('sprints.list'),
      api.call('customFields.list'),
      api.call('tasks.properties'),
    ]);
    listed = { tasks, labels, sprints, fields, properties };
    // A change of ours landed while the list was on its way: it may be stale.
  } while (before.stale() && !asked.stale());
  return asked.stale() ? undefined : listed;
}
