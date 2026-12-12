import {
  TASK_PRIORITIES,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  placementProblem,
  type DatabaseRow,
  type Property,
  type PropertyChoice,
  type PropertyValue,
  type RowValues,
  type Sprint,
  type Task,
  type TaskLabel,
} from '@ariadne/contracts';
import { queryRows } from '@ariadne/database';
import { PRIORITY_LABELS } from './task-fields.ts';
import { boardOrder } from './task-moves.ts';
import {
  findTask,
  scoped,
  visible,
  type TaskFieldChange,
  type TasksContext,
} from './tasks-context.ts';

/*
 * A project's tasks as rows of the shared database table (#1172): what a
 * task holds of its own (its key, status, priority, due day, labels, type,
 * epic, sprint, progress, and when it was made and changed) reads as
 * properties built into tasks, beside the task properties its project
 * added. The table draws, sorts and totals them all alike; a value set on a
 * built-in one goes to the task as the list and board set it.
 */

/** The columns built into tasks, by id. Saved views name them this way. */
export const TASK_COLUMNS = [
  'key',
  'status',
  'priority',
  'due',
  'labels',
  'type',
  'epic',
  'sprint',
  'progress',
  'created',
  'updated',
] as const;
export type TaskColumn = (typeof TASK_COLUMNS)[number];

/** Built-in columns hidden until shown. */
export const HIDDEN_BY_DEFAULT: readonly TaskColumn[] = [
  'sprint',
  'created',
  'updated',
];

/** Built-in columns nobody types into: Ariadne works them out. */
const READ_ONLY: ReadonlySet<string> = new Set<TaskColumn>([
  'key',
  'progress',
  'created',
  'updated',
]);

export const isTaskColumn = (id: string): id is TaskColumn =>
  (TASK_COLUMNS as readonly string[]).includes(id);

/** Whether column `id` is built into tasks and set only by Ariadne. */
export const isReadOnly = (id: string): boolean => READ_ONLY.has(id);

/** What the built-in columns offer, from what the tasks view knows. */
interface ColumnSources {
  /** The project shown, which the properties belong to; '' for all tasks. */
  databaseId: string;
  labels: readonly TaskLabel[];
  sprints: readonly Sprint[];
  /** The epics a task can go into. */
  epics: readonly Task[];
}

const STATUS_GROUPS = { todo: 'todo', doing: 'doing', done: 'done' } as const;
const STATUS_COLORS = { todo: 'gray', doing: 'blue', done: 'green' } as const;
const PRIORITY_COLORS = {
  low: 'gray',
  medium: 'yellow',
  high: 'orange',
  urgent: 'red',
} as const;

/** The sprints as options: open ones first, closed ones marked. */
function sprintChoices(sprints: readonly Sprint[]): PropertyChoice[] {
  const open = sprints.filter((s) => s.closedAt === null);
  const closed = sprints.filter((s) => s.closedAt !== null);
  return [
    ...open.map((s) => ({ id: s.id, name: s.name, color: 'blue' as const })),
    ...closed.map((s) => ({ id: s.id, name: `${s.name} (closed)` })),
  ];
}

/** The columns built into tasks, as properties the table can show. */
function taskColumns(sources: ColumnSources): Property[] {
  const { databaseId } = sources;
  const property = (
    id: TaskColumn,
    name: string,
    type: Property['type'],
    options: Property['options'] = {},
  ): Property => ({ id, databaseId, name, type, options });
  return [
    property('key', 'Key', 'text'),
    property('status', 'Status', 'status', {
      choices: TASK_STATUSES.map((status) => ({
        id: status,
        name: TASK_STATUS_LABELS[status],
        group: STATUS_GROUPS[status],
        color: STATUS_COLORS[status],
      })),
    }),
    property('priority', 'Priority', 'select', {
      choices: TASK_PRIORITIES.filter((p) => p !== 'none').map((p) => ({
        id: p,
        name: PRIORITY_LABELS[p],
        color: PRIORITY_COLORS[p],
      })),
    }),
    property('due', 'Due', 'date'),
    property('labels', 'Labels', 'multiSelect', {
      choices: sources.labels.map(({ id, name, color }) => ({
        id,
        name,
        color,
      })),
    }),
    property('type', 'Type', 'select', {
      choices: [
        { id: 'task', name: 'Task' },
        { id: 'epic', name: 'Epic', color: 'purple' },
      ],
    }),
    property('epic', 'Epic', 'select', {
      choices: sources.epics.map((epic) => ({
        id: epic.id,
        name: epic.title || 'Untitled',
        color: 'purple',
      })),
    }),
    property('sprint', 'Sprint', 'select', {
      choices: sprintChoices(sources.sprints),
    }),
    property('progress', 'Progress', 'number', {
      numberFormat: 'progress',
    }),
    property('created', 'Created', 'createdTime'),
    property('updated', 'Updated', 'editedTime'),
  ];
}

/** Done and all tasks right inside each task, by id. */
function tally(tasks: readonly Task[]) {
  const counts = new Map<string, { done: number; total: number }>();
  for (const task of tasks) {
    if (!task.parentId) continue;
    const count = counts.get(task.parentId) ?? { done: 0, total: 0 };
    count.total += 1;
    if (task.status === 'done') count.done += 1;
    counts.set(task.parentId, count);
  }
  return counts;
}

/**
 * The epic each task is in, by task id: the nearest epic above it. One
 * pass with a cache per task, so a deep tree costs no more than a flat one.
 */
function epicsOf(tasks: readonly Task[]): Map<string, string | undefined> {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const found = new Map<string, string | undefined>();
  const epicAbove = (task: Task, seen: Set<string>): string | undefined => {
    if (found.has(task.id)) return found.get(task.id);
    const parent = task.parentId ? byId.get(task.parentId) : undefined;
    let epic: string | undefined;
    if (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      epic = parent.kind === 'epic' ? parent.id : epicAbove(parent, seen);
    }
    found.set(task.id, epic);
    return epic;
  };
  for (const task of tasks) epicAbove(task, new Set([task.id]));
  return found;
}

/** `task`'s own values, by built-in column, empty ones left out. */
function ownValues(
  task: Task,
  epic: string | undefined,
  count: { done: number; total: number } | undefined,
): RowValues {
  const values: RowValues = {
    key: task.key,
    status: task.status,
    type: task.kind,
  };
  if (task.priority !== 'none') values.priority = task.priority;
  if (task.dueDate) values.due = { start: task.dueDate };
  if (task.labels.length > 0) values.labels = [...task.labels];
  if (epic) values.epic = epic;
  if (task.sprintId) values.sprint = task.sprintId;
  if (count && count.total > 0) {
    values.progress = Math.round((count.done / count.total) * 100);
  }
  return values;
}

/** A row per task, `shown` in order, every task of `all` read for epics and progress. */
function taskRows(shown: readonly Task[], all: readonly Task[]): DatabaseRow[] {
  const counts = tally(all);
  const epics = epicsOf(all);
  return shown.map((task) => ({
    id: task.id,
    title: task.title,
    values: {
      ...task.fieldValues,
      ...ownValues(task, epics.get(task.id), counts.get(task.id)),
    },
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    createdBy: 'user',
    editedBy: 'user',
  }));
}

/** A task change to store `value` in built-in column `id`. */
export type ColumnChange =
  | {
      kind: 'fields';
      fields: TaskFieldChange;
      /** What the cell shows until the host answers, if not the value. */
      shown?: PropertyValue | null;
      /** What was left out of the value, to say so. */
      note?: string;
    }
  | { kind: 'status'; status: Task['status'] }
  /** Can't be set this way, and why. */
  | { kind: 'refused'; why: string };

/** A due day: one day, so a range's end and a time are left out. */
function dueChange(value: PropertyValue | null): ColumnChange {
  const date =
    value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : undefined;
  const day = date ? date.start.slice(0, 10) : null;
  const trimmed = !!date && (!!date.end || date.start.length > 10);
  return {
    kind: 'fields',
    fields: { dueDate: day },
    shown: day ? { start: day } : null,
    ...(trimmed
      ? { note: 'A due date is one day: only its first day was kept.' }
      : {}),
  };
}

/**
 * `task` as a `kind` under `parentId` (its parent when left out), or why
 * the hierarchy refuses it: an epic stays at the top, and an epic in
 * another project can't take it.
 */
function placed(
  task: Task,
  tasks: readonly Task[],
  kind: Task['kind'],
  parentId: string | null = kind === 'epic' ? null : task.parentId,
): ColumnChange {
  const parent = findTask(tasks, parentId ?? undefined);
  const why =
    parent && parent.projectId !== task.projectId
      ? `${parent.key} is in another project.`
      : placementProblem(tasks, task.id, { kind, parentId });
  if (why) return { kind: 'refused', why };
  return {
    kind: 'fields',
    fields: {
      ...(kind === task.kind ? {} : { kind }),
      ...(parentId === task.parentId ? {} : { parentId }),
    },
  };
}

const asText = (value: PropertyValue | null): string | null =>
  typeof value === 'string' ? value : null;

/** What storing `value` (null to take it off) in column `id` of `task` does. */
export function columnChange(
  id: TaskColumn,
  value: PropertyValue | null,
  task: Task,
  tasks: readonly Task[],
): ColumnChange {
  switch (id) {
    case 'status': {
      const status = TASK_STATUSES.find((s) => s === value);
      return status
        ? { kind: 'status', status }
        : { kind: 'refused', why: 'A task always has a status.' };
    }
    case 'priority': {
      const priority = TASK_PRIORITIES.find((p) => p === value) ?? 'none';
      return { kind: 'fields', fields: { priority } };
    }
    case 'due':
      return dueChange(value);
    case 'labels':
      return {
        kind: 'fields',
        fields: { labels: Array.isArray(value) ? [...value] : [] },
      };
    case 'type':
      return placed(task, tasks, value === 'epic' ? 'epic' : 'task');
    case 'epic':
      return placed(task, tasks, task.kind, asText(value));
    case 'sprint':
      return { kind: 'fields', fields: { sprintId: asText(value) } };
    default:
      return { kind: 'refused', why: 'Ariadne sets this one itself.' };
  }
}

/** What the table shows of `context`: its columns and its rows, in order. */
export interface TableContent {
  /** Every column it can show: built-in ones, then task properties. */
  properties: Property[];
  /** The tasks shown, as rows, sorted as the table's settings say. */
  rows: DatabaseRow[];
}

/** Values on their way to the host, by task and then column; null takes one off. */
export type PendingValues = ReadonlyMap<
  string,
  ReadonlyMap<string, PropertyValue | null>
>;

/** `row` with `pending` laid over its values. */
function withPending(row: DatabaseRow, pending: PendingValues): DatabaseRow {
  const mine = pending.get(row.id);
  if (!mine || mine.size === 0) return row;
  const values = { ...row.values };
  for (const [id, value] of mine) {
    if (value === null) delete values[id];
    else values[id] = value;
  }
  return { ...row, values };
}

/**
 * Every column the table can show for `context`: the built-in ones, then
 * the task properties of the project shown (every project's for all tasks).
 */
export function tableProperties(context: TasksContext): Property[] {
  return [
    ...taskColumns({
      databaseId: context.project ?? '',
      labels: context.labels,
      sprints: context.sprints,
      epics: scoped(context).filter((task) => task.kind === 'epic'),
    }),
    ...context.properties.filter(
      (p) => context.project === undefined || p.databaseId === context.project,
    ),
  ];
}

/**
 * The table's columns and rows for `context`: the tasks the filters let
 * through, in board order (status, then place) unless the table sorts
 * them, with values still on their way laid over.
 */
export function tableContent(
  context: TasksContext,
  pending: PendingValues = new Map(),
): TableContent {
  const properties = tableProperties(context);
  const shown = visible(context).sort(boardOrder);
  const rows = taskRows(shown, context.tasks).map((row) =>
    withPending(row, pending),
  );
  return {
    properties,
    rows: queryRows({ properties, rows }, { sorts: context.table.sorts }),
  };
}
