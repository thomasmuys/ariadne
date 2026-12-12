import {
  Calculation,
  DatabaseSort,
  MAX_COLUMN_WIDTH,
  MAX_SORTS,
  MIN_COLUMN_WIDTH,
  TITLE_FIELD,
  type DatabaseViewSettings,
  type SavedViewSettings,
} from '@ariadne/contracts';
import { HIDDEN_BY_DEFAULT, TASK_COLUMNS } from './task-columns.ts';

/*
 * The task table's own settings (#1172), in the shape a database view
 * keeps them: its columns' order, the hidden ones, widths, wrap, footer
 * totals and sorts. A saved view keeps them as its `table`; storage keeps
 * the view's own. Settings saved before the shared table (a column per
 * field as `field:<id>`, one sort by `column`) read as they meant.
 */

export type TableSettings = Pick<
  DatabaseViewSettings,
  'order' | 'hidden' | 'widths' | 'wrap' | 'calculations' | 'sorts'
>;

export const TABLE_KEY = 'ariadne.tasks.table';

export const DEFAULT_TABLE: TableSettings = {
  order: [...TASK_COLUMNS],
  hidden: [...HIDDEN_BY_DEFAULT],
  widths: {},
  wrap: false,
  calculations: {},
  sorts: [],
};

/** Columns' ids as views saved before #1172 named them. */
const RENAMED: Partial<Record<string, string>> = { parent: 'epic' };

/** Most columns a table keeps settings for, as a saved view allows. */
const MAX_COLUMNS = 200;

/** A column id as now named, or undefined for none (the title, junk). */
function columnId(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 80) return undefined;
  const id = value.startsWith('field:') ? value.slice(6) : value;
  if (!id || id === TITLE_FIELD) return undefined;
  return RENAMED[id] ?? id;
}

/** A column a sort can go by: any column's id, the title too. */
const sortColumn = (value: unknown) =>
  value === TITLE_FIELD ? TITLE_FIELD : columnId(value);

function columnList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.slice(0, MAX_COLUMNS).map(columnId);
  return [...new Set(ids.filter((id) => id !== undefined))];
}

function record<T>(
  value: unknown,
  read: (entry: unknown) => T | undefined,
): Record<string, T> {
  if (typeof value !== 'object' || value === null) return {};
  const kept: Record<string, T> = {};
  for (const [key, entry] of Object.entries(value).slice(0, MAX_COLUMNS)) {
    const id = columnId(key);
    const got = read(entry);
    if (id !== undefined && got !== undefined) kept[id] = got;
  }
  return kept;
}

const width = (value: unknown) =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= MIN_COLUMN_WIDTH &&
  value <= MAX_COLUMN_WIDTH
    ? value
    : undefined;

/** The sorts kept, or the one sort a view kept before #1172. */
function sortsOf(raw: {
  sorts?: unknown;
  sort?: unknown;
}): TableSettings['sorts'] {
  if (Array.isArray(raw.sorts)) {
    return raw.sorts.slice(0, MAX_SORTS).flatMap((entry) => {
      const sort = DatabaseSort.safeParse(entry).data;
      const property = sort && sortColumn(sort.property);
      return sort && property ? [{ ...sort, property }] : [];
    });
  }
  const old = raw.sort as { column?: unknown; direction?: unknown } | null;
  if (typeof old !== 'object' || old === null) return [];
  const property = sortColumn(old.column);
  const direction: DatabaseSort['direction'] | undefined =
    old.direction === 'asc'
      ? 'ascending'
      : old.direction === 'desc'
        ? 'descending'
        : undefined;
  return property && direction ? [{ property, direction }] : [];
}

/**
 * Table settings from any value (stored or saved in a view), dropping what
 * can't be read. Built-in columns a stored order lacks were added since:
 * they come after the others, hidden if hidden by default.
 */
export function tableSettingsFrom(parsed: unknown): TableSettings {
  if (typeof parsed !== 'object' || parsed === null) return fresh();
  const raw = parsed as Record<string, unknown>;
  const order = columnList(raw.order);
  const hidden = columnList(raw.hidden);
  for (const column of TASK_COLUMNS) {
    if (order.includes(column)) continue;
    order.push(column);
    if (HIDDEN_BY_DEFAULT.includes(column) && !hidden.includes(column)) {
      hidden.push(column);
    }
  }
  return {
    order,
    hidden,
    widths: record(raw.widths, width),
    wrap: raw.wrap === true,
    calculations: record(
      raw.calculations,
      (c) => Calculation.safeParse(c).data,
    ),
    sorts: sortsOf(raw),
  };
}

function fresh(): TableSettings {
  return structuredClone(DEFAULT_TABLE);
}

/** The table settings `storage` kept, or the default ones. */
export function storedTable(storage: Pick<Storage, 'getItem'>): TableSettings {
  try {
    const stored = storage.getItem(TABLE_KEY);
    return stored ? tableSettingsFrom(JSON.parse(stored)) : fresh();
  } catch {
    // Unreadable, or storage unavailable: the default columns.
    return fresh();
  }
}

/** The settings as a saved view keeps them, always in the same shape. */
export function savedTable(table: TableSettings): SavedViewSettings['table'] {
  return {
    order: [...table.order],
    hidden: [...table.hidden],
    sorts: table.sorts.map((sort) => ({ ...sort })),
    widths: { ...table.widths },
    wrap: table.wrap,
    calculations: { ...table.calculations },
  };
}
