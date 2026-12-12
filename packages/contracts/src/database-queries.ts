import { z } from 'zod';
import { PageId } from './pages.ts';
import { Property, RowAuthor, RowValues } from './databases.ts';

/*
 * How a database's rows are filtered, sorted, searched and totalled
 * (#995): what views save and agents send. The rules themselves live in
 * `packages/database`, so the host and the app apply them alike.
 */

/** One row of a database with its values, as views and agents read it. */
export const DatabaseRow = z.object({
  id: PageId,
  title: z.string(),
  /** Values by property id, the ID's number included. */
  values: RowValues,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  createdBy: RowAuthor,
  editedBy: RowAuthor,
});
export type DatabaseRow = z.infer<typeof DatabaseRow>;

/** A database's properties and live rows, in the database's order. */
export const DatabaseTable = z.object({
  properties: z.array(Property),
  rows: z.array(DatabaseRow),
});
export type DatabaseTable = z.infer<typeof DatabaseTable>;

/** Most rows one call reads again after a change names them. */
export const MAX_ROWS_READ_AGAIN = 5_000;

/** Most rows one call finds covers for: a screenful of cards and more. */
export const MAX_COVERS = 200;

export const DatabaseRowMethods = {
  /**
   * A database's properties and live rows with their values, in the
   * database's order: what a view filters, sorts and totals.
   */
  'databases.table': {
    params: z.object({ id: PageId }),
    result: DatabaseTable,
  },
  /**
   * A database's properties alone, in order: what setting up a rollup
   * over a relation to it reads (#1140).
   */
  'databases.properties': {
    params: z.object({ id: PageId }),
    result: z.array(Property),
  },
  /**
   * The rows among `ids` that are live rows of the database now, in its
   * order: what a view reads again when `databases.changed` names rows. A
   * row left out was trashed or moved out of it.
   */
  'databases.rows': {
    params: z.object({
      databaseId: PageId,
      ids: z.array(PageId).max(MAX_ROWS_READ_AGAIN),
    }),
    result: z.array(DatabaseRow),
  },
  /**
   * The first image in each of rows `ids`, as a stored file's address, for
   * a gallery's covers (#909); null for a row with none. Rows not in the
   * database are left out.
   */
  'databases.covers': {
    params: z.object({
      databaseId: PageId,
      ids: z.array(PageId).max(MAX_COVERS),
    }),
    result: z.array(z.object({ id: PageId, src: z.string().nullable() })),
  },
} as const;

/** What a filter's property is called when it means the row's title. */
export const TITLE_FIELD = 'title';

/**
 * How a filter compares a row's value with its own. Each property type
 * takes some of them (`operatorsFor` in `packages/database`).
 */
export const FILTER_OPERATORS = [
  'is',
  'is_not',
  'contains',
  'does_not_contain',
  'starts_with',
  'ends_with',
  'greater_than',
  'less_than',
  'at_least',
  'at_most',
  'before',
  'after',
  'on_or_before',
  'on_or_after',
  'is_within',
  'is_empty',
  'is_not_empty',
] as const;
export const FilterOperator = z.enum(FILTER_OPERATORS);
export type FilterOperator = z.infer<typeof FilterOperator>;

/** Days a date filter can name instead of a calendar day. */
export const RELATIVE_DAYS = [
  'today',
  'tomorrow',
  'yesterday',
  'one_week_ago',
  'one_week_from_now',
  'one_month_ago',
  'one_month_from_now',
] as const;
export type RelativeDay = (typeof RELATIVE_DAYS)[number];

/** Spans `is_within` takes, counted from today. */
export const DATE_SPANS = [
  'past_week',
  'past_month',
  'past_year',
  'next_week',
  'next_month',
  'next_year',
] as const;
export type DateSpan = (typeof DATE_SPANS)[number];

/** Most conditions in one group, and groups and conditions in a filter. */
export const MAX_FILTER_ITEMS = 20;

/**
 * A value a filter compares with: words, a number, a tick, an option's id,
 * a day (`2026-12-31`), a relative day, a span or an author.
 */
export const FilterValue = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
]);
export type FilterValue = z.infer<typeof FilterValue>;

/** Keeps rows whose `property` (an id, or `title`) passes `operator`. */
export const FilterCondition = z.object({
  property: z.string().max(100),
  operator: FilterOperator,
  /** Left out for `is_empty` and `is_not_empty`. */
  value: FilterValue.optional(),
});
export type FilterCondition = z.infer<typeof FilterCondition>;

/** Whether a row must pass every item (`and`) or one of them (`or`). */
export const FilterJoin = z.enum(['and', 'or']);
export type FilterJoin = z.infer<typeof FilterJoin>;

/** Conditions joined their own way, inside a filter. */
export const FilterGroup = z.object({
  join: FilterJoin,
  conditions: z.array(FilterCondition).max(MAX_FILTER_ITEMS),
});
export type FilterGroup = z.infer<typeof FilterGroup>;

/** A view's filter: conditions and groups of them, two levels deep. */
export const DatabaseFilter = z.object({
  join: FilterJoin,
  items: z.array(z.union([FilterCondition, FilterGroup])).max(MAX_FILTER_ITEMS),
});
export type DatabaseFilter = z.infer<typeof DatabaseFilter>;

/** Most sorts one view applies, the first deciding first. */
export const MAX_SORTS = 10;

/** Orders rows by `property` (an id, or `title`); empty values go last. */
export const DatabaseSort = z.object({
  property: z.string().max(100),
  direction: z.enum(['ascending', 'descending']),
});
export type DatabaseSort = z.infer<typeof DatabaseSort>;

/** What rows a view shows, and in what order. */
export const DatabaseQuery = z.object({
  filter: DatabaseFilter.optional(),
  sorts: z.array(DatabaseSort).max(MAX_SORTS).optional(),
  /** Words every row shown has in its title or values. */
  search: z.string().max(200).optional(),
});
export type DatabaseQuery = z.infer<typeof DatabaseQuery>;

/**
 * What a column's footer totals. Each property type takes some of them
 * (`calculationsFor` in `packages/database`).
 */
export const CALCULATIONS = [
  'count',
  'empty',
  'filled',
  'percent_empty',
  'percent_filled',
  'unique',
  'sum',
  'average',
  'median',
  'min',
  'max',
  'range',
  'checked',
  'unchecked',
  'percent_checked',
] as const;
export const Calculation = z.enum(CALCULATIONS);
export type Calculation = z.infer<typeof Calculation>;

/** Each calculation's name in the app; dates' min and max read as dates do. */
export const CALCULATION_NAMES: Record<Calculation, string> = {
  count: 'Count all',
  empty: 'Count empty',
  filled: 'Count not empty',
  percent_empty: 'Percent empty',
  percent_filled: 'Percent not empty',
  unique: 'Count unique values',
  sum: 'Sum',
  average: 'Average',
  median: 'Median',
  min: 'Min',
  max: 'Max',
  range: 'Range',
  checked: 'Checked',
  unchecked: 'Unchecked',
  percent_checked: 'Percent checked',
};
