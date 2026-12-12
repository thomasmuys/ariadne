import { z } from 'zod';
import { Calculation, DatabaseSort, MAX_SORTS } from './database-queries.ts';
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from './database-views.ts';
import { ProjectId } from './projects.ts';
import { DUE_FILTERS, PRIORITY_FILTERS } from './tasks.ts';

export const SavedViewId = z.uuid();
export type SavedViewId = z.infer<typeof SavedViewId>;

/**
 * How the tasks are laid out: one list of sections, one column per status,
 * a table with a row per task and a column per field, or a calendar of due
 * dates.
 */
export const TASK_LAYOUTS = ['list', 'board', 'table', 'calendar'] as const;
export type TasksLayout = (typeof TASK_LAYOUTS)[number];

/** A saved view's name: one line, no surrounding spaces. */
export const SavedViewName = z
  .string()
  .max(200)
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'Give the view a name.').max(60));

/** The most views one project (or all tasks) can keep. */
export const MAX_SAVED_VIEWS = 30;

/** An id, a `field:<id>` key or a filter word such as `any`. */
const SettingKey = z.string().max(80);
/** Table columns: built-in ones and task properties by id (older views wrote `field:<id>`). */
const Columns = z.array(SettingKey).max(200);

/**
 * What a saved view shows: its layout, its filters and order, and the
 * table's columns. The app reads it the way it reads its own stored
 * settings, dropping what it no longer knows (a deleted label, a field).
 */
export const SavedViewSettings = z.object({
  layout: z.enum(TASK_LAYOUTS),
  filters: z.object({
    priority: z.enum(PRIORITY_FILTERS),
    due: z.enum(DUE_FILTERS),
    label: SettingKey,
    epic: SettingKey,
    sprint: SettingKey,
    field: SettingKey,
    sort: SettingKey,
    group: z.enum(['none', 'epic']),
    /** What the list groups by; views saved before #820 group by status. */
    listGroup: SettingKey.optional(),
    /** Whether the list shows groups with no tasks; shown before #820. */
    emptyGroups: z.boolean().optional(),
  }),
  table: z.object({
    order: Columns,
    hidden: Columns,
    /** The one sort views kept before the shared table (#1172). */
    sort: z
      .object({ column: SettingKey, direction: z.enum(['asc', 'desc']) })
      .optional(),
    /** The table's sorts, as a database view keeps them (#1172). */
    sorts: z.array(DatabaseSort).max(MAX_SORTS).optional(),
    /** Columns' widths in pixels; a column not listed has the default. */
    widths: z
      .record(
        SettingKey,
        z.number().int().min(MIN_COLUMN_WIDTH).max(MAX_COLUMN_WIDTH),
      )
      .optional(),
    /** Whether long text wraps onto more lines instead of being cut. */
    wrap: z.boolean().optional(),
    /** What each column's footer totals. */
    calculations: z.record(SettingKey, Calculation).optional(),
  }),
});
export type SavedViewSettings = z.infer<typeof SavedViewSettings>;

/**
 * A named set of task view settings, shown as a tab above the tasks of its
 * project, or above all tasks when `projectId` is null.
 */
export const SavedView = z.object({
  id: SavedViewId,
  projectId: ProjectId.nullable(),
  name: z.string(),
  settings: SavedViewSettings,
});
export type SavedView = z.infer<typeof SavedView>;

export const SavedViewMethods = {
  /** Every saved view, by project, in the order they were made. */
  'savedViews.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(SavedView),
  },
  /** Saves a view after the others of its project. */
  'savedViews.create': {
    params: z.object({
      projectId: ProjectId.nullable(),
      name: SavedViewName,
      settings: SavedViewSettings,
    }),
    result: SavedView,
  },
  /** Renames a view, or saves new settings into it. */
  'savedViews.update': {
    params: z
      .object({
        id: SavedViewId,
        name: SavedViewName.optional(),
        settings: SavedViewSettings.optional(),
      })
      .refine((c) => c.name !== undefined || c.settings !== undefined, {
        error: 'Give the view a new name or settings.',
      }),
    result: SavedView,
  },
  'savedViews.delete': {
    params: z.object({ id: SavedViewId }),
    result: z.object({ deleted: SavedViewId }),
  },
} as const;

/** Events the host pushes about saved views. */
export const SavedViewEvents = [
  /** Saved views were created, renamed, changed or deleted. */
  z.object({
    type: z.literal('event'),
    event: z.literal('savedViews.changed'),
    data: z.object({}),
  }),
] as const;
