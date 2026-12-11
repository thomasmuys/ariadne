import {
  hasChoices,
  propertyValueText,
  type Property,
  type RowAuthor,
  type RowValues,
} from '@ariadne/contracts';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { pageAuthors, pagePropertyValues } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages } from '../db/schema.ts';
import { live, PageError } from '../page-rows.ts';
import { giveIds, propertiesOf } from './properties.ts';
import { findProperty } from './row-input.ts';
import { databasesAmong } from './store.ts';

/*
 * A database's rows for agents (#935): read in one go, then filtered,
 * sorted and paged. The views of #908 will filter in SQL; agents read a
 * page of rows at a time, so this stays simple until then.
 */

/** One row of a database with its values. */
export interface TableRow {
  id: string;
  title: string;
  values: RowValues;
  createdAt: string;
  updatedAt: string;
  createdBy: RowAuthor;
  editedBy: RowAuthor;
}

export interface Table {
  properties: Property[];
  /** The live rows, in their order. */
  rows: TableRow[];
}

/** SQLite takes so many values per statement; ask in slices. */
const SLICE = 500;

/** Database `id`'s properties and live rows, each row's ID given. */
export function readTable(db: WorkspaceDb, id: string): Table {
  return db.transaction((tx) => {
    if (!databasesAmong(tx, [id]).has(id)) {
      throw new PageError('That page is not a database.');
    }
    giveIds(tx, id);
    const rows = tx
      .select()
      .from(pages)
      .where(and(eq(pages.parentId, id), live))
      .orderBy(asc(pages.position))
      .all()
      .map((page): TableRow => ({
        id: page.id,
        title: page.title,
        values: {},
        createdAt: page.createdAt,
        updatedAt: page.updatedAt,
        createdBy: 'user',
        editedBy: 'user',
      }));
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (let at = 0; at < rows.length; at += SLICE) {
      const ids = rows.slice(at, at + SLICE).map((row) => row.id);
      for (const value of tx
        .select()
        .from(pagePropertyValues)
        .where(inArray(pagePropertyValues.pageId, ids))
        .all()) {
        const row = byId.get(value.pageId);
        if (row) row.values[value.propertyId] = value.value;
      }
      for (const author of tx
        .select()
        .from(pageAuthors)
        .where(inArray(pageAuthors.pageId, ids))
        .all()) {
        const row = byId.get(author.pageId);
        if (!row) continue;
        row.createdBy = author.createdBy;
        row.editedBy = author.editedBy;
      }
    }
    return { properties: propertiesOf(tx, id), rows };
  });
}

/** How a filter compares a row's value with the words it gives. */
export const FILTER_OPS = [
  'is',
  'is_not',
  'contains',
  'is_empty',
  'is_not_empty',
  'greater_than',
  'less_than',
] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export interface RowFilter {
  /** A property's name or id, or `title`. */
  property: string;
  op: FilterOp;
  value?: string | number | boolean | undefined;
}

export interface RowQuery {
  filters?: readonly RowFilter[] | undefined;
  sort?: { property: string; descending?: boolean | undefined } | undefined;
}

/** A row's value as filters and sorts compare it. */
type Comparable = string | number | null;

/** What a row has for `property` (or its title), to compare. */
function comparable(row: TableRow, property: Property | 'title'): Comparable {
  if (property === 'title') return row.title.trim() || null;
  const { type } = property;
  if (type === 'createdTime') return row.createdAt;
  if (type === 'editedTime') return row.updatedAt;
  if (type === 'createdBy' || type === 'editedBy') return row[type];
  const value = row.values[property.id];
  if (value === undefined) return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 'yes' : null;
  if (typeof value === 'object' && !Array.isArray(value)) return value.start;
  return propertyValueText(property, value) || null;
}

/** Each name a value has: one per option of a multi-select. */
function words(row: TableRow, property: Property | 'title'): string[] {
  if (property !== 'title' && hasChoices(property.type)) {
    const ids = [row.values[property.id]].flat();
    return (property.options.choices ?? [])
      .filter((choice) => ids.includes(choice.id))
      .map((choice) => choice.name.toLocaleLowerCase());
  }
  const value = comparable(row, property);
  return value === null ? [] : [String(value).toLocaleLowerCase()];
}

const compare = (a: Comparable, b: Comparable): number => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
};

/** The given words as the property's kind of value, for greater or less. */
function bound(property: Property | 'title', given: string): Comparable {
  if (property !== 'title' && property.type === 'number') {
    const number = Number(given);
    if (!Number.isFinite(number)) {
      throw new PageError(`${property.name} compares with a number.`);
    }
    return number;
  }
  return given.replace(' ', 'T');
}

function matcher(
  properties: readonly Property[],
  { property: ref, op, value }: RowFilter,
): (row: TableRow) => boolean {
  const property =
    ref.trim().toLocaleLowerCase() === 'title'
      ? ('title' as const)
      : findProperty(properties, ref);
  const given = value === undefined ? '' : String(value).toLocaleLowerCase();
  if (op !== 'is_empty' && op !== 'is_not_empty' && value === undefined) {
    throw new PageError(`Give a value to compare ${ref} with.`);
  }
  switch (op) {
    case 'is_empty':
      return (row) => comparable(row, property) === null;
    case 'is_not_empty':
      return (row) => comparable(row, property) !== null;
    case 'is':
      return (row) => words(row, property).includes(given);
    case 'is_not':
      return (row) => !words(row, property).includes(given);
    case 'contains':
      return (row) => words(row, property).some((w) => w.includes(given));
    case 'greater_than':
    case 'less_than': {
      const limit = bound(property, given);
      const sign = op === 'greater_than' ? 1 : -1;
      return (row) => {
        const own = comparable(row, property);
        return own !== null && compare(own, limit) * sign > 0;
      };
    }
  }
}

/** The rows that pass every filter, sorted when asked. */
export function queryRows(table: Table, query: RowQuery): TableRow[] {
  const tests = (query.filters ?? []).map((f) => matcher(table.properties, f));
  const found = table.rows.filter((row) => tests.every((test) => test(row)));
  const { sort } = query;
  if (!sort) return found;
  const property =
    sort.property.trim().toLocaleLowerCase() === 'title'
      ? ('title' as const)
      : findProperty(table.properties, sort.property);
  const sign = sort.descending ? -1 : 1;
  // Empty values go last either way.
  return found.toSorted((a, b) => {
    const x = comparable(a, property);
    const y = comparable(b, property);
    if (x === null || y === null) return compare(x, y);
    return compare(x, y) * sign;
  });
}
