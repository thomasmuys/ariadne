import {
  progressOf,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type CustomField,
  type Task,
  type TaskLabel,
} from '@ariadne/contracts';
import {
  compareValues,
  fieldIdOf,
  fieldKey,
  fieldName,
  isFieldKey,
  fieldValueOf,
  sortValue,
  type FieldKey,
} from '../custom-fields/field-filters.ts';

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
type BuiltInColumn = (typeof TABLE_COLUMNS)[number];
/** A built-in column, or a custom field's (`field:<id>`). */
export type TableColumn = BuiltInColumn | FieldKey;

const COLUMN_LABELS: Record<BuiltInColumn, string> = {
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

/** A column's heading: its name, or its custom field's. */
export function columnLabel(
  column: TableColumn,
  fields: readonly CustomField[],
): string {
  return isFieldKey(column) ? fieldName(column, fields) : COLUMN_LABELS[column];
}

/** The key opens a task, so it always shows. */
export const FIXED_COLUMNS: readonly TableColumn[] = ['key'];

type SortDirection = 'asc' | 'desc';
export interface TableSort {
  column: TableColumn;
  direction: SortDirection;
}

/**
 * The table's columns, which of them are hidden, and its sort. Custom
 * fields' columns are kept for every project; only those shown count.
 */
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
  TABLE_COLUMNS.includes(value as BuiltInColumn) || isFieldKey(value);

/**
 * Reads stored table settings, dropping anything unknown. Columns added
 * since they were stored join at their default place, hidden if hidden by
 * default.
 */
export function parseTableSettings(stored: string | null): TableSettings {
  if (!stored) return tableSettingsFrom(null);
  try {
    return tableSettingsFrom(JSON.parse(stored));
  } catch {
    return tableSettingsFrom(null);
  }
}

/** The table settings `storage` kept, or the default ones. */
export function storedTable(storage: Pick<Storage, 'getItem'>): TableSettings {
  try {
    return parseTableSettings(storage.getItem(TABLE_KEY));
  } catch {
    // Storage unavailable: the default columns.
    return tableSettingsFrom(null);
  }
}

/**
 * Table settings from any value (stored or saved in a view), as
 * `parseTableSettings` reads them.
 */
export function tableSettingsFrom(parsed: unknown): TableSettings {
  const fresh = (): TableSettings => ({
    order: [...DEFAULT_TABLE.order],
    hidden: [...DEFAULT_TABLE.hidden],
  });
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

/**
 * Every column the table can show now, in order: the built-in ones and the
 * columns of `fieldIds`, the custom fields in view. A field never placed
 * goes at the end.
 */
export function tableOrder(
  settings: TableSettings,
  fieldIds: readonly string[] = [],
): TableColumn[] {
  const keys = fieldIds.map(fieldKey);
  return [
    ...settings.order.filter((c) => !isFieldKey(c) || keys.includes(c)),
    ...keys.filter((key) => !settings.order.includes(key)),
  ];
}

/** The columns shown, in order, with those of `fieldIds`. */
export function shownColumns(
  settings: TableSettings,
  fieldIds: readonly string[] = [],
): TableColumn[] {
  return tableOrder(settings, fieldIds).filter(
    (column) => !settings.hidden.includes(column),
  );
}

/**
 * Moves `column` one place left (-1) or right (+1) among the columns shown
 * (with those of `fieldIds`), past any hidden ones, so a move is always
 * visible. Other projects' field columns keep their places.
 */
export function moveShownColumn(
  settings: TableSettings,
  column: TableColumn,
  delta: -1 | 1,
  fieldIds: readonly string[] = [],
): TableSettings {
  const shown = shownColumns(settings, fieldIds);
  const neighbour = shown[shown.indexOf(column) + delta];
  if (!shown.includes(column) || !neighbour) return settings;
  const current = tableOrder(settings, fieldIds);
  const order = current.filter((c) => c !== column);
  const at = order.indexOf(neighbour) + (delta > 0 ? 1 : 0);
  order.splice(at, 0, column);
  const elsewhere = settings.order.filter((c) => !current.includes(c));
  return { ...settings, order: [...order, ...elsewhere] };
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

/** What `sortTable` looks things up in. */
export interface TableData {
  /** Every task, for parents and progress. */
  all: readonly Task[];
  labels: readonly TaskLabel[];
  fields: readonly CustomField[];
}

/** Made once: `localeCompare` with options makes a collator per call. */
const byText = new Intl.Collator(undefined, {
  sensitivity: 'base',
  numeric: true,
});

/**
 * The tasks in table order. Without a sort, the board's: status, then
 * position. Empty values (no title, priority, due date, labels, parent,
 * subtasks or custom field value) stay last either way; ties keep board
 * order.
 */
export function sortTable(
  rows: readonly Task[],
  sort: TableSort | undefined,
  { all, labels, fields }: TableData,
): Task[] {
  const status = (t: Task) => TASK_STATUSES.indexOf(t.status);
  const boardOrder = (a: Task, b: Task) =>
    status(a) - status(b) ||
    a.position - b.position ||
    keyNumber(a) - keyNumber(b);
  if (!sort) return [...rows].sort(boardOrder);
  const text = (a: string, b: string) => byText.compare(a, b);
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
  const value: Record<BuiltInColumn, (t: Task) => string | number | undefined> =
    {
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
  const { column } = sort;
  const field = isFieldKey(column)
    ? fields.find((f) => f.id === fieldIdOf(column))
    : undefined;
  const get = isFieldKey(column)
    ? (t: Task) => field && sortValue(field, fieldValueOf(t, field))
    : value[column];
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
    return compareValues(x, y) * sign || boardOrder(a, b);
  });
}
