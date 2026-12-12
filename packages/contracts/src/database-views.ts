import { z } from 'zod';
import {
  Calculation,
  DatabaseFilter,
  DatabaseSort,
  FilterCondition,
  FilterGroup,
  MAX_FILTER_ITEMS,
  MAX_SORTS,
} from './database-queries.ts';
import { PageId } from './pages.ts';

/*
 * Views of a database (#997): named tabs above its rows, each with its own
 * filter, sorts, shown properties, column order, widths, wrap and footer
 * totals. They live in the `views` table, beside the task views.
 */

/** How a view lays the rows out: cells, cards (#909), or by date (#910). */
export const DATABASE_LAYOUTS = [
  'table',
  'board',
  'list',
  'gallery',
  'calendar',
  'timeline',
] as const;
export const DatabaseLayout = z.enum(DATABASE_LAYOUTS);
export type DatabaseLayout = z.infer<typeof DatabaseLayout>;

/** Each layout's name in the app. */
export const DATABASE_LAYOUT_NAMES: Record<DatabaseLayout, string> = {
  table: 'Table',
  board: 'Board',
  list: 'List',
  gallery: 'Gallery',
  calendar: 'Calendar',
  timeline: 'Timeline',
};

/** Layouts that group their rows: a board's columns, a list's sections. */
export const layoutGroups = (layout: DatabaseLayout): boolean =>
  layout === 'board' || layout === 'list';

/** Layouts that place their rows by a date: on days, or along a line. */
export const layoutDates = (layout: DatabaseLayout): boolean =>
  layout === 'calendar' || layout === 'timeline';

/** How much a calendar shows at once: a month, or one week. */
export const CALENDAR_RANGES = ['month', 'week'] as const;
export const CalendarRange = z.enum(CALENDAR_RANGES);
export type CalendarRange = z.infer<typeof CalendarRange>;

/** How close a timeline looks: a column per day, or days to fit weeks or months. */
export const TIMELINE_ZOOMS = ['day', 'week', 'month'] as const;
export const TimelineZoom = z.enum(TIMELINE_ZOOMS);
export type TimelineZoom = z.infer<typeof TimelineZoom>;

/** How rows grouped by a date go together: by the day, week, month or year. */
export const DATE_GROUPINGS = ['day', 'week', 'month', 'year'] as const;
export const DateGrouping = z.enum(DATE_GROUPINGS);
export type DateGrouping = z.infer<typeof DateGrouping>;

/** How big a board's or gallery's cards are. */
export const CARD_SIZES = ['small', 'medium', 'large'] as const;
export const CardSize = z.enum(CARD_SIZES);
export type CardSize = z.infer<typeof CardSize>;

/** What a gallery card shows on top: the row's first image, or nothing. */
export const CARD_COVERS = ['image', 'none'] as const;
export const CardCover = z.enum(CARD_COVERS);
export type CardCover = z.infer<typeof CardCover>;

/** A group's key: an option's id, a day, `true` or `false`; `''` for none. */
const GroupKey = z.string().max(100);
/** Most groups whose order or folding a view keeps. */
/** How many groups a view keeps an order or a fold for, per property. */
export const MAX_GROUP_KEYS = 400;

export const DatabaseViewId = z.uuid();
export type DatabaseViewId = z.infer<typeof DatabaseViewId>;

/** Most views one database keeps. */
export const MAX_DATABASE_VIEWS = 30;

/** A column's narrowest and widest width, in pixels. */
export const MIN_COLUMN_WIDTH = 80;
export const MAX_COLUMN_WIDTH = 1000;

/** A view's name: one line, no surrounding spaces. */
export const DatabaseViewName = z
  .string()
  .max(200)
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'Give the view a name.').max(60));

/** A column: a property's id, or `title`. */
const ColumnId = z.string().max(100);
const Columns = z.array(ColumnId).max(200);

/** What a view shows, and how. */
export const DatabaseViewSettings = z.object({
  layout: DatabaseLayout,
  filter: DatabaseFilter,
  sorts: z.array(DatabaseSort).max(MAX_SORTS),
  /** Columns in the view's order; properties not listed follow, in theirs. */
  order: Columns,
  /** Columns the view hides. The title always shows. */
  hidden: Columns,
  /** Columns' widths in pixels; a column not listed has the default. */
  widths: z.record(
    ColumnId,
    z.number().int().min(MIN_COLUMN_WIDTH).max(MAX_COLUMN_WIDTH),
  ),
  /** Whether long text wraps onto more lines instead of being cut. */
  wrap: z.boolean(),
  /** What each column's footer totals. */
  calculations: z.record(ColumnId, Calculation),
  /** The property a board's columns or a list's sections go by, if any. */
  groupBy: ColumnId.nullable(),
  /** The property the groups are split by again: a board's rows. */
  subGroupBy: ColumnId.nullable(),
  /** How a date property groups. */
  dateGrouping: DateGrouping,
  /** Whether groups that hold no rows go. */
  hideEmptyGroups: z.boolean(),
  /** Groups' order by property, where moved: keys not listed follow. */
  groupOrder: z.record(ColumnId, z.array(GroupKey).max(MAX_GROUP_KEYS)),
  /** Folded groups, as `property:key`. */
  folded: z.array(z.string().max(200)).max(MAX_GROUP_KEYS),
  cardSize: CardSize,
  cover: CardCover,
  /** The date a calendar or timeline places rows by, if any. */
  dateBy: ColumnId.nullable(),
  calendarRange: CalendarRange,
  timelineZoom: TimelineZoom,
});
export type DatabaseViewSettings = z.infer<typeof DatabaseViewSettings>;

/** A new view's settings: a table of every row, in the database's order. */
export const DEFAULT_VIEW_SETTINGS: DatabaseViewSettings = {
  layout: 'table',
  filter: { join: 'and', items: [] },
  sorts: [],
  order: [],
  hidden: [],
  widths: {},
  wrap: false,
  calculations: {},
  groupBy: null,
  subGroupBy: null,
  dateGrouping: 'month',
  hideEmptyGroups: false,
  groupOrder: {},
  folded: [],
  cardSize: 'medium',
  cover: 'image',
  dateBy: null,
  calendarRange: 'month',
  timelineZoom: 'week',
};

/** The name of the view a database starts with. */
export const FIRST_VIEW_NAME = 'Table';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The entries of `list` that `schema` reads, up to `max`. */
function each<T>(list: unknown, schema: z.ZodType<T>, max: number): T[] {
  if (!Array.isArray(list)) return [];
  const kept: T[] = [];
  for (const item of list.slice(0, max * 4)) {
    const parsed = schema.safeParse(item);
    if (parsed.success) kept.push(parsed.data);
    if (kept.length === max) break;
  }
  return kept;
}

/** A group's conditions one by one; a group with none left goes. */
function readFilter(raw: unknown): DatabaseViewSettings['filter'] {
  if (!isRecord(raw)) return DEFAULT_VIEW_SETTINGS.filter;
  const join = raw.join === 'or' ? 'or' : 'and';
  const items: DatabaseViewSettings['filter']['items'] = [];
  for (const item of Array.isArray(raw.items) ? raw.items : []) {
    if (items.length === MAX_FILTER_ITEMS) break;
    if (isRecord(item) && 'conditions' in item) {
      const conditions = each(
        item.conditions,
        FilterCondition,
        MAX_FILTER_ITEMS,
      );
      const group = FilterGroup.safeParse({ join: item.join, conditions });
      if (group.success && conditions.length > 0) items.push(group.data);
      continue;
    }
    const condition = FilterCondition.safeParse(item);
    if (condition.success) items.push(condition.data);
  }
  return { join, items };
}

/** The entries of a record whose value `schema` reads. */
function readRecord<T>(raw: unknown, schema: z.ZodType<T>): Record<string, T> {
  const kept: Record<string, T> = {};
  if (!isRecord(raw)) return kept;
  for (const [key, value] of Object.entries(raw).slice(0, 400)) {
    const parsed = schema.safeParse(value);
    if (parsed.success && ColumnId.safeParse(key).success) {
      kept[key] = parsed.data;
    }
  }
  return kept;
}

/**
 * A view's stored settings, read entry by entry: a filter condition, sort,
 * width or total this build doesn't know (a newer build's, or a damaged
 * one) drops only itself, and what is missing takes the default.
 */
export function readViewSettings(raw: unknown): DatabaseViewSettings {
  const stored = isRecord(raw) ? raw : {};
  const layout = DatabaseLayout.safeParse(stored.layout);
  return {
    layout: layout.success ? layout.data : DEFAULT_VIEW_SETTINGS.layout,
    filter: readFilter(stored.filter),
    sorts: each(stored.sorts, DatabaseSort, MAX_SORTS),
    order: each(stored.order, ColumnId, 200),
    hidden: each(stored.hidden, ColumnId, 200),
    widths: readRecord(
      stored.widths,
      z.number().int().min(MIN_COLUMN_WIDTH).max(MAX_COLUMN_WIDTH),
    ),
    wrap: stored.wrap === true,
    calculations: readRecord(stored.calculations, Calculation),
    ...readGrouping(stored),
  };
}

/** One of `schema`'s values, or `fallback` for anything else. */
const oneOf = <T>(schema: z.ZodType<T>, raw: unknown, fallback: T): T => {
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
};

/** A view's grouping, cards and dates as stored, each read on its own. */
function readGrouping(stored: Record<string, unknown>) {
  const d = DEFAULT_VIEW_SETTINGS;
  const keys = z.array(GroupKey).max(MAX_GROUP_KEYS);
  return {
    groupBy: oneOf(ColumnId.nullable(), stored.groupBy, d.groupBy),
    subGroupBy: oneOf(ColumnId.nullable(), stored.subGroupBy, d.subGroupBy),
    dateGrouping: oneOf(DateGrouping, stored.dateGrouping, d.dateGrouping),
    hideEmptyGroups: stored.hideEmptyGroups === true,
    groupOrder: readRecord(stored.groupOrder, keys),
    folded: each(stored.folded, z.string().max(200), MAX_GROUP_KEYS),
    cardSize: oneOf(CardSize, stored.cardSize, d.cardSize),
    cover: oneOf(CardCover, stored.cover, d.cover),
    dateBy: oneOf(ColumnId.nullable(), stored.dateBy, d.dateBy),
    calendarRange: oneOf(CalendarRange, stored.calendarRange, d.calendarRange),
    timelineZoom: oneOf(TimelineZoom, stored.timelineZoom, d.timelineZoom),
  };
}

/** A view of a database, shown as a tab above its rows. */
export const DatabaseView = z.object({
  id: DatabaseViewId,
  databaseId: PageId,
  name: z.string(),
  settings: DatabaseViewSettings,
});
export type DatabaseView = z.infer<typeof DatabaseView>;

/** A deleted view and where it stood, so Undo puts it back as it was. */
export const DatabaseViewSnapshot = z.object({
  view: DatabaseView,
  /** Its place among the database's views, from 0. */
  position: z.number().int().min(0),
});
export type DatabaseViewSnapshot = z.infer<typeof DatabaseViewSnapshot>;

export const DatabaseViewMethods = {
  /**
   * A database's views, in their order. A database without any gets its
   * first, a table of every row, so there is always one to show.
   */
  'databases.views': {
    params: z.object({ databaseId: PageId }),
    result: z.array(DatabaseView),
  },
  /** Adds a view after view `after`, or at the end. */
  'databases.createView': {
    params: z.object({
      databaseId: PageId,
      name: DatabaseViewName,
      settings: DatabaseViewSettings.optional(),
      after: DatabaseViewId.optional(),
    }),
    result: DatabaseView,
  },
  /** Renames a view, or keeps new settings in it. */
  'databases.updateView': {
    params: z
      .object({
        id: DatabaseViewId,
        name: DatabaseViewName.optional(),
        settings: DatabaseViewSettings.optional(),
      })
      .refine((c) => c.name !== undefined || c.settings !== undefined, {
        error: 'Give the view a new name or settings.',
      }),
    result: DatabaseView,
  },
  /** Copies a view right after it, named “… copy”. */
  'databases.duplicateView': {
    params: z.object({ id: DatabaseViewId }),
    result: DatabaseView,
  },
  /** Moves a view to place `to` (from 0); answers with the new order. */
  'databases.moveView': {
    params: z.object({ id: DatabaseViewId, to: z.number().int().min(0) }),
    result: z.array(DatabaseView),
  },
  /** Deletes a view, never a database's last; answers with it, for Undo. */
  'databases.deleteView': {
    params: z.object({ id: DatabaseViewId }),
    result: DatabaseViewSnapshot,
  },
  /** Puts a deleted view back where it stood. */
  'databases.restoreView': {
    params: z.object({ snapshot: DatabaseViewSnapshot }),
    result: DatabaseView,
  },
} as const;

export const DatabaseViewEvents = [
  /**
   * A database's views changed: all of them, in order. Sent to every
   * client, the one that made the change too.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('databases.viewsChanged'),
    data: z.object({
      databaseId: PageId,
      views: z.array(DatabaseView),
    }),
  }),
] as const;
