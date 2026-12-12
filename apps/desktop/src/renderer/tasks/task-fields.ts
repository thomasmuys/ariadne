import {
  DUE_FILTERS,
  epicOf,
  matchesDue,
  matchesPriority,
  PRIORITY_FILTERS,
  TASK_PRIORITIES,
  type DueFilter,
  type LabelColor,
  type CustomField,
  type PriorityFilter,
  type Task,
  type TaskLabel,
  type TaskPriority,
} from '@ariadne/contracts';
import {
  byField,
  fieldIdOf,
  fieldName,
  isFieldFilter,
  isFieldKey,
  matchesFieldFilter,
  type FieldKey,
} from '../custom-fields/field-filters.ts';
import { el } from '../dom.ts';

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  none: 'No priority',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

export const PRIORITY_FILTER_LABELS: Record<PriorityFilter, string> = {
  any: 'Any priority',
  urgent: 'Urgent',
  high: 'High and up',
  medium: 'Medium and up',
  low: 'Low and up',
  none: 'No priority',
};

export const DUE_FILTER_LABELS: Record<DueFilter, string> = {
  any: 'Any due date',
  overdue: 'Overdue',
  today: 'Due today',
  week: 'Due this week',
  later: 'Due later',
  none: 'No due date',
};

/**
 * How tasks are ordered within a group. `manual` is the dragged order;
 * `newest` (Created) and `updated` put the latest first.
 */
export const TASK_SORTS = [
  'manual',
  'priority',
  'due',
  'newest',
  'updated',
  'title',
] as const;
type BuiltInSort = (typeof TASK_SORTS)[number];
/** A built-in order, or a custom field's (`field:<id>`). */
export type TaskSort = BuiltInSort | FieldKey;

const isFieldSort = (sort: TaskSort): sort is FieldKey =>
  sort.startsWith('field:');

export const SORT_LABELS: Record<BuiltInSort, string> = {
  manual: 'Manual order',
  priority: 'Priority',
  due: 'Due date',
  newest: 'Created',
  updated: 'Updated',
  title: 'Title',
};

/** What `sort` orders by, as the sort menu names it. */
export function sortLabel(
  sort: TaskSort,
  fields: readonly CustomField[],
): string {
  return isFieldSort(sort) ? fieldName(sort, fields) : SORT_LABELS[sort];
}

export const COLOR_LABELS: Record<LabelColor, string> = {
  gray: 'Gray',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
};

/** What the task list and board show: filters plus an order. */
export interface TaskFilters {
  priority: PriorityFilter;
  due: DueFilter;
  /** `any`, `none` (tasks without labels) or a label id. */
  label: string;
  /** `any`, `none` (tasks in no epic) or an epic's id: it and its tasks. */
  epic: string;
  /**
   * `any`, `current` (the current sprint: the open one that starts first),
   * `none` (the backlog: tasks in no sprint) or a sprint's id.
   */
  sprint: string;
  /** `any`, or a custom field and what it holds (see `matchesFieldFilter`). */
  field: string;
  sort: TaskSort;
  /** The board in one row per epic, or not. */
  group: TaskGroup;
  /** What the list groups its tasks by (`task-groups.ts`). */
  listGroup: ListGrouping;
  /** Whether the list shows groups with no tasks in them. */
  emptyGroups: boolean;
}

const TASK_GROUPS = ['none', 'epic'] as const;
type TaskGroup = (typeof TASK_GROUPS)[number];

/**
 * What the list can group by: a field of every task, a custom choice
 * field (`field:<id>`), or nothing (one plain list).
 */
export const LIST_GROUPINGS = [
  'status',
  'priority',
  'project',
  'label',
  'epic',
  'sprint',
  'due',
  'none',
] as const;
type BuiltInGrouping = (typeof LIST_GROUPINGS)[number];
export type ListGrouping = BuiltInGrouping | FieldKey;
export const GROUPING_LABELS: Record<BuiltInGrouping, string> = {
  status: 'Status',
  priority: 'Priority',
  project: 'Project',
  label: 'Label',
  epic: 'Epic',
  sprint: 'Sprint',
  due: 'Due date',
  none: 'No grouping',
};

/** What `grouping` groups by, as the Display menu names it. */
export function groupingLabel(
  grouping: ListGrouping,
  fields: readonly CustomField[],
): string {
  return isFieldKey(grouping)
    ? fieldName(grouping, fields)
    : GROUPING_LABELS[grouping];
}

export const NO_FILTERS: TaskFilters = {
  priority: 'any',
  due: 'any',
  label: 'any',
  epic: 'any',
  sprint: 'any',
  field: 'any',
  sort: 'manual',
  group: 'none',
  listGroup: 'status',
  emptyGroups: true,
};

export const FILTERS_KEY = 'ariadne.tasks.filters';

/** True when some tasks may be hidden. */
export function isFiltered(filters: TaskFilters): boolean {
  return (
    filters.priority !== 'any' ||
    filters.due !== 'any' ||
    filters.label !== 'any' ||
    filters.epic !== 'any' ||
    filters.sprint !== 'any' ||
    filters.field !== 'any'
  );
}

/** Reads stored filters, dropping anything unknown. */
export function parseFilters(stored: string | null): TaskFilters {
  if (!stored) return { ...NO_FILTERS };
  try {
    return filtersFrom(JSON.parse(stored));
  } catch {
    return { ...NO_FILTERS };
  }
}

/** Filters from any value (stored or saved in a view), dropping anything unknown. */
export function filtersFrom(parsed: unknown): TaskFilters {
  if (typeof parsed !== 'object' || parsed === null) return { ...NO_FILTERS };
  const raw: Partial<Record<keyof TaskFilters, unknown>> = parsed;
  const pick = <T extends string>(
    options: readonly T[],
    value: unknown,
    or: T,
  ) => (options.includes(value as T) ? (value as T) : or);
  const id = (value: unknown) =>
    typeof value === 'string' && value.length <= 64 ? value : 'any';
  return {
    priority: pick(PRIORITY_FILTERS, raw.priority, 'any'),
    due: pick(DUE_FILTERS, raw.due, 'any'),
    label: id(raw.label),
    epic: id(raw.epic),
    sprint: id(raw.sprint),
    field: isFieldFilter(raw.field) ? raw.field : 'any',
    sort: isFieldKey(raw.sort)
      ? raw.sort
      : pick(TASK_SORTS, raw.sort, 'manual'),
    group: pick(TASK_GROUPS, raw.group, 'none'),
    listGroup: isFieldKey(raw.listGroup)
      ? raw.listGroup
      : pick(LIST_GROUPINGS, raw.listGroup, 'status'),
    emptyGroups: raw.emptyGroups !== false,
  };
}

/** The filters `storage` kept, or none when it can't be read. */
export function storedFilters(storage: Pick<Storage, 'getItem'>): TaskFilters {
  try {
    return parseFilters(storage.getItem(FILTERS_KEY));
  } catch {
    // Storage unavailable: show everything.
    return { ...NO_FILTERS };
  }
}

/**
 * The epic a task belongs to for grouping: the epic itself for an epic, the
 * nearest epic above it otherwise, or `none`.
 */
export function laneOf(tasks: readonly Task[], task: Task): string {
  if (task.kind === 'epic') return task.id;
  return epicOf(tasks, task)?.id ?? 'none';
}

/**
 * Whether `task` is in the sprint `filter` names. `current` is the sprint
 * with id `current`; with none running, no task is in it.
 */
function matchesSprint(
  task: Task,
  filter: string,
  current: string | undefined,
): boolean {
  if (filter === 'any') return true;
  if (filter === 'none') return task.sprintId === null;
  const id = filter === 'current' ? current : filter;
  return id !== undefined && task.sprintId === id;
}

/**
 * The tasks the filters let through, in the order given. `currentSprint` is
 * the id of the current sprint, if any.
 */
export function filterTasks(
  tasks: readonly Task[],
  filters: TaskFilters,
  today: string,
  currentSprint?: string,
): Task[] {
  return tasks.filter(
    (task) =>
      (filters.epic === 'any' || laneOf(tasks, task) === filters.epic) &&
      matchesSprint(task, filters.sprint, currentSprint) &&
      matchesPriority(task.priority, filters.priority) &&
      matchesDue(task, filters.due, today) &&
      matchesFieldFilter(task, filters.field) &&
      (filters.label === 'any' ||
        (filters.label === 'none'
          ? task.labels.length === 0
          : task.labels.includes(filters.label))),
  );
}

const rank = (priority: TaskPriority) => TASK_PRIORITIES.indexOf(priority);

/** Made once: `localeCompare` with options makes a collator per call. */
const byTitle = new Intl.Collator(undefined, { sensitivity: 'base' });

/**
 * Tasks of one status in `sort` order. Ties, and `manual`, keep position
 * order. Tasks without a due date, or without a value for the custom field
 * sorted by, come after those with one. A field not in `fields` keeps
 * position order.
 */
export function sortTasks(
  tasks: readonly Task[],
  sort: TaskSort,
  fields: readonly CustomField[] = [],
): Task[] {
  const byPosition = (a: Task, b: Task) => a.position - b.position;
  if (isFieldSort(sort)) {
    const field = fields.find((f) => f.id === fieldIdOf(sort));
    return [...tasks].sort(field ? byField(field, byPosition) : byPosition);
  }
  const compare: Record<BuiltInSort, (a: Task, b: Task) => number> = {
    manual: byPosition,
    priority: (a, b) => rank(b.priority) - rank(a.priority) || byPosition(a, b),
    due: (a, b) =>
      (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
      rank(b.priority) - rank(a.priority) ||
      byPosition(a, b),
    newest: (a, b) =>
      b.createdAt.localeCompare(a.createdAt) || byPosition(a, b),
    updated: (a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) || byPosition(a, b),
    title: (a, b) => byTitle.compare(a.title, b.title) || byPosition(a, b),
  };
  return [...tasks].sort(compare[sort]);
}

/**
 * A due date for people: Today, Tomorrow, Yesterday, a weekday within the
 * coming week, else the date (with the year when it is not this year's).
 */
export function dueText(due: string, today: string): string {
  const day = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  const days = Math.round((day(due) - day(today)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  const date = new Date(day(due));
  if (days > 1 && days < 7) {
    return date.toLocaleDateString(undefined, {
      weekday: 'short',
      timeZone: 'UTC',
    });
  }
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(due.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });
}

/** A due date that has passed on a task that is not done. */
export function isOverdue(task: Task, today: string): boolean {
  return (
    task.dueDate !== null && task.dueDate < today && task.status !== 'done'
  );
}

/** A label as a small coloured chip with its name. */
export function labelChip(label: TaskLabel): HTMLSpanElement {
  const chip = el('span');
  chip.className = 'label-chip';
  chip.dataset.color = label.color;
  chip.textContent = label.name;
  return chip;
}
