import {
  progressOf,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type Task,
  type TaskLabel,
} from '@ariadne/contracts';

/** The columns the task table can show, in their default order. */
export const TABLE_COLUMNS = [
  'key',
  'title',
  'status',
  'priority',
  'due',
  'labels',
  'type',
  'parent',
  'progress',
  'created',
] as const;
export type TableColumn = (typeof TABLE_COLUMNS)[number];

export const COLUMN_LABELS: Record<TableColumn, string> = {
  key: 'Key',
  title: 'Title',
  status: 'Status',
  priority: 'Priority',
  due: 'Due',
  labels: 'Labels',
  type: 'Type',
  parent: 'Parent',
  progress: 'Progress',
  created: 'Created',
};

/** The key opens a task, so it always shows. */
export const FIXED_COLUMNS: readonly TableColumn[] = ['key'];

export type SortDirection = 'asc' | 'desc';
export interface TableSort {
  column: TableColumn;
  direction: SortDirection;
}

/** The table's columns, which of them are hidden, and its sort. */
export interface TableSettings {
  order: TableColumn[];
  hidden: TableColumn[];
  /** Undefined: board order (status, then position). */
  sort?: TableSort;
}

export const TABLE_KEY = 'ariadne.tasks.table';

export const DEFAULT_TABLE: TableSettings = {
  order: [...TABLE_COLUMNS],
  hidden: ['created'],
};

const isColumn = (value: unknown): value is TableColumn =>
  TABLE_COLUMNS.includes(value as TableColumn);

/**
 * Reads stored table settings, dropping anything unknown. Columns added
 * since they were stored join at their default place, hidden if hidden by
 * default.
 */
export function parseTableSettings(stored: string | null): TableSettings {
  const fresh = (): TableSettings => ({
    order: [...DEFAULT_TABLE.order],
    hidden: [...DEFAULT_TABLE.hidden],
  });
  if (!stored) return fresh();
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return fresh();
  }
  if (typeof parsed !== 'object' || parsed === null) return fresh();
  const raw: { order?: unknown; hidden?: unknown; sort?: unknown } = parsed;
  const known = Array.isArray(raw.order)
    ? [...new Set(raw.order.filter(isColumn))]
    : [];
  const order = [...known];
  // A column the stored order lacks goes after the one before it by default.
  TABLE_COLUMNS.forEach((column, index) => {
    if (order.includes(column)) return;
    const before = TABLE_COLUMNS.slice(0, index).findLast((c) =>
      order.includes(c),
    );
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, column);
  });
  const hidden = Array.isArray(raw.hidden)
    ? [...new Set(raw.hidden.filter(isColumn))]
    : [];
  for (const column of DEFAULT_TABLE.hidden) {
    if (!known.includes(column) && !hidden.includes(column)) {
      hidden.push(column);
    }
  }
  const settings: TableSettings = {
    order,
    hidden: hidden.filter((column) => !FIXED_COLUMNS.includes(column)),
  };
  const sort = raw.sort as { column?: unknown; direction?: unknown } | null;
  if (
    typeof sort === 'object' &&
    sort !== null &&
    isColumn(sort.column) &&
    // A hidden column sorts nothing: no header would show it.
    !settings.hidden.includes(sort.column) &&
    (sort.direction === 'asc' || sort.direction === 'desc')
  ) {
    settings.sort = { column: sort.column, direction: sort.direction };
  }
  return settings;
}

/** The columns shown, in order. */
export function shownColumns(settings: TableSettings): TableColumn[] {
  return settings.order.filter((column) => !settings.hidden.includes(column));
}

/**
 * Moves `column` one place left (-1) or right (+1) among the columns shown,
 * past any hidden ones, so a move is always visible.
 */
export function moveShownColumn(
  settings: TableSettings,
  column: TableColumn,
  delta: -1 | 1,
): TableSettings {
  const shown = shownColumns(settings);
  const neighbour = shown[shown.indexOf(column) + delta];
  if (!shown.includes(column) || !neighbour) return settings;
  const order = settings.order.filter((c) => c !== column);
  const at = order.indexOf(neighbour) + (delta > 0 ? 1 : 0);
  order.splice(at, 0, column);
  return { ...settings, order };
}

/** Shows or hides a column; fixed columns always show. */
export function setHidden(
  settings: TableSettings,
  column: TableColumn,
  hide: boolean,
): TableSettings {
  if (FIXED_COLUMNS.includes(column)) return settings;
  const hidden = settings.hidden.filter((c) => c !== column);
  if (hide) hidden.push(column);
  const next: TableSettings = { ...settings, hidden };
  // A hidden column no longer sorts the table.
  if (hide && settings.sort?.column === column) delete next.sort;
  return next;
}

/** A header click: ascending, then descending, then back to board order. */
export function nextSort(
  current: TableSort | undefined,
  column: TableColumn,
): TableSort | undefined {
  if (current?.column !== column) return { column, direction: 'asc' };
  if (current.direction === 'asc') return { column, direction: 'desc' };
  return undefined;
}

const keyNumber = (task: Task) => Number(task.key.replace(/^\D+/, '')) || 0;

/**
 * The tasks in table order. Without a sort, the board's: status, then
 * position. Empty values (no title, priority, due date, labels, parent or
 * subtasks) stay last either way; ties keep board order.
 */
export function sortTable(
  rows: readonly Task[],
  sort: TableSort | undefined,
  all: readonly Task[],
  labels: readonly TaskLabel[],
): Task[] {
  const status = (t: Task) => TASK_STATUSES.indexOf(t.status);
  const boardOrder = (a: Task, b: Task) =>
    status(a) - status(b) ||
    a.position - b.position ||
    keyNumber(a) - keyNumber(b);
  if (!sort) return [...rows].sort(boardOrder);
  const text = (a: string, b: string) =>
    a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  const names = new Map(labels.map((label) => [label.id, label.name]));
  const byId = new Map(all.map((task) => [task.id, task]));
  const labelText = (t: Task) =>
    t.labels
      .map((id) => names.get(id))
      .filter((name): name is string => name !== undefined)
      .sort(text)
      .join(', ');
  const parentText = (t: Task) => {
    const parent = t.parentId ? byId.get(t.parentId) : undefined;
    return parent ? parent.title || 'Untitled' : '';
  };
  const share = (t: Task) => {
    const { done, total } = progressOf(all, t.id);
    return total === 0 ? undefined : done / total;
  };
  /** A value to compare by; undefined sorts last in both directions. */
  const value: Record<TableColumn, (t: Task) => string | number | undefined> = {
    key: keyNumber,
    title: (t) => t.title || undefined,
    status,
    priority: (t) =>
      t.priority === 'none' ? undefined : TASK_PRIORITIES.indexOf(t.priority),
    due: (t) => t.dueDate ?? undefined,
    labels: (t) => labelText(t) || undefined,
    type: (t) => (t.kind === 'epic' ? 0 : 1),
    parent: (t) => parentText(t) || undefined,
    progress: share,
    created: (t) => t.createdAt,
  };
  const get = value[sort.column];
  // Once per task: some values (progress) walk the whole tree.
  const values = new Map(rows.map((task) => [task.id, get(task)]));
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = values.get(a.id);
    const y = values.get(b.id);
    if (x === undefined || y === undefined) {
      if (x !== y) return x === undefined ? 1 : -1;
      return boardOrder(a, b);
    }
    const compared =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : text(String(x), String(y));
    return compared * sign || boardOrder(a, b);
  });
}
