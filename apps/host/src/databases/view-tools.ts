import {
  CALENDAR_RANGES,
  DATABASE_LAYOUTS,
  DatabaseViewName,
  DEFAULT_VIEW_SETTINGS,
  layoutDates,
  layoutGroups,
  PageId,
  TIMELINE_ZOOMS,
  TITLE_FIELD,
  type CalendarRange,
  type DatabaseLayout,
  type DatabaseQuery,
  type DatabaseView,
  type TimelineZoom,
  type Property,
} from '@ariadne/contracts';
import {
  canDateBy,
  defaultDateBy,
  defaultGroupBy,
  groupsBy,
  today,
} from '@ariadne/database';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AGENT_ORIGIN } from '../origins.ts';
import { PageError } from '../page-rows.ts';
import type { Databases } from './databases.ts';
import { QueryShape, resolveQuery, type QueryInput } from './query-input.ts';
import { findProperty } from './row-input.ts';

/*
 * Views of a database for agents and the assistant (#997): what each view
 * shows, in words for get_database, the view query_database starts from,
 * and create_view, which saves a filter and sorts as a new tab.
 */

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});

/** A column's name: a property's, or Title. */
const nameOf = (properties: readonly Property[], id: string) =>
  id === TITLE_FIELD
    ? 'Title'
    : (properties.find((p) => p.id === id)?.name ?? undefined);

/** What a view shows, in one line. */
export function viewLine(
  view: DatabaseView,
  properties: readonly Property[],
): string {
  const { filter, sorts, hidden, layout, groupBy, subGroupBy, dateBy } =
    view.settings;
  const conditions = filter.items.reduce(
    (count, item) =>
      count + ('conditions' in item ? item.conditions.length : 1),
    0,
  );
  const by = [groupBy, subGroupBy].flatMap((id) =>
    id && layoutGroups(layout) ? (nameOf(properties, id) ?? []) : [],
  );
  const dated =
    layoutDates(layout) && dateBy ? nameOf(properties, dateBy) : undefined;
  const parts = [
    `${layout}${by.length > 0 ? ` grouped by ${by.join(', then ')}` : ''}${dated ? ` by ${dated}` : ''}`,
    conditions > 0
      ? `${conditions} filter${conditions === 1 ? '' : 's'} (${filter.join})`
      : 'every row',
  ];
  const sorted = sorts.flatMap((sort) => {
    const name = nameOf(properties, sort.property);
    return name ? [`${name} ${sort.direction}`] : [];
  });
  if (sorted.length > 0) parts.push(`sorted by ${sorted.join(', ')}`);
  const hides = hidden.flatMap((id) => nameOf(properties, id) ?? []);
  if (hides.length > 0) parts.push(`hides ${hides.join(', ')}`);
  return `- ${view.name} (id: ${view.id}): ${parts.join('; ')}`;
}

/** The view `ref` (an id or a name) of database `id`. */
export function findView(
  databases: Databases,
  id: string,
  ref: string,
): DatabaseView {
  const all = databases.views.list(id);
  const wanted = ref.trim().toLocaleLowerCase();
  const found =
    all.find((view) => view.id === ref.trim()) ??
    all.find((view) => view.name.toLocaleLowerCase() === wanted);
  if (!found) {
    throw new PageError(
      `This database has no view ${ref}. Its views: ${all.map((v) => v.name).join(', ')}.`,
    );
  }
  return found;
}

/**
 * The query `input` asks for, starting from view `ref`'s filter and sorts
 * when it names one; a filter or sorts given win over the view's.
 */
export function queryFor(
  databases: Databases,
  table: { id: string; properties: readonly Property[] },
  input: QueryInput & { view?: string | undefined },
  now: string,
): DatabaseQuery {
  const { id, properties } = table;
  const asked = resolveQuery(properties, input, now);
  if (input.view === undefined) return asked;
  const { filter, sorts } = findView(databases, id, input.view).settings;
  return {
    filter: asked.filter ?? filter,
    sorts: asked.sorts ?? sorts,
    ...(asked.search === undefined ? {} : { search: asked.search }),
  };
}

/**
 * The date property `ref` names, for a calendar or timeline; its first
 * date (or created or edited time) when left out.
 */
function dateFor(
  properties: readonly Property[],
  ref: string | undefined,
  layout: DatabaseLayout,
): string | null {
  if (!layoutDates(layout)) return null;
  if (ref === undefined) return defaultDateBy(properties);
  const property = findProperty(properties, ref);
  if (!canDateBy(property.type)) {
    throw new PageError(
      `${property.name} can't place rows in time: pick a date, created time or edited time property.`,
    );
  }
  return property.id;
}

/**
 * The property `ref` names, if rows can be grouped by it; for a board with
 * none named (`fallback`), its first status or else groupable property.
 */
function groupFor(
  properties: readonly Property[],
  ref: string | undefined,
  fallback: boolean,
): string | null {
  if (ref === undefined) return fallback ? defaultGroupBy(properties) : null;
  const property = findProperty(properties, ref);
  if (!groupsBy(property)) {
    throw new PageError(
      `${property.name} can't group rows: pick a select, multi-select, status, checkbox, date or person property, or a formula that gives a checkbox or date.`,
    );
  }
  return property.id;
}

export function createViewTool(
  server: McpServer,
  {
    databases,
    guard,
  }: {
    databases: Databases;
    guard: <A>(
      run: (args: A) => ReturnType<typeof text>,
    ) => (args: A) => ReturnType<typeof text>;
  },
): void {
  server.registerTool(
    'create_view',
    {
      title: 'Create view',
      description:
        'Save a view of a database: a tab above its rows with its own filter and sorts, as query_database takes them, and the properties it hides. It shows as a table, as a board, list or gallery of cards, or by a date as a calendar or timeline; a board or list can group its rows by a select, multi-select, status, checkbox, date or person property (a board needs one; it takes the first status or select when left out), and a board can split its columns again into lanes. A calendar or timeline places rows by `date_by`, a date, created time or edited time property (the first date when left out); a timeline draws a date range as a bar. A calendar shows a `calendar_range` of a month or a week, a timeline a `timeline_zoom` of days, weeks or months. Returns its id; read its rows with query_database and `view`.',
      inputSchema: {
        database_id: PageId,
        name: z.string().max(60),
        filter: QueryShape.filter,
        sorts: QueryShape.sorts,
        hide: z.array(z.string().max(100)).max(100).optional(),
        layout: z.enum(DATABASE_LAYOUTS).optional(),
        group_by: z.string().max(100).optional(),
        sub_group_by: z.string().max(100).optional(),
        date_by: z.string().max(100).optional(),
        calendar_range: z.enum(CALENDAR_RANGES).optional(),
        timeline_zoom: z.enum(TIMELINE_ZOOMS).optional(),
      },
    },
    guard(
      ({
        database_id: id,
        name,
        hide = [],
        layout = 'table',
        group_by: groupBy,
        sub_group_by: subGroupBy,
        date_by: dateBy,
        calendar_range: calendarRange = DEFAULT_VIEW_SETTINGS.calendarRange,
        timeline_zoom: timelineZoom = DEFAULT_VIEW_SETTINGS.timelineZoom,
        ...input
      }: Pick<QueryInput, 'filter' | 'sorts'> & {
        database_id: string;
        name: string;
        hide?: string[] | undefined;
        layout?: DatabaseLayout | undefined;
        group_by?: string | undefined;
        sub_group_by?: string | undefined;
        date_by?: string | undefined;
        calendar_range?: CalendarRange | undefined;
        timeline_zoom?: TimelineZoom | undefined;
      }) => {
        const named = DatabaseViewName.safeParse(name);
        if (!named.success) throw new PageError('Give the view a name.');
        const { properties } = databases.table(id);
        const query = resolveQuery(properties, input, today());
        const grouping = {
          groupBy: groupFor(properties, groupBy, layout === 'board'),
          subGroupBy: groupFor(properties, subGroupBy, false),
        };
        if (grouping.subGroupBy && grouping.subGroupBy === grouping.groupBy) {
          throw new PageError(
            'Sub-group by another property than the one the view groups by.',
          );
        }
        const view = databases.views.create(
          id,
          {
            name: named.data,
            settings: {
              ...DEFAULT_VIEW_SETTINGS,
              filter: query.filter ?? DEFAULT_VIEW_SETTINGS.filter,
              sorts: query.sorts ?? [],
              hidden: hide.map((ref) => findProperty(properties, ref).id),
              layout,
              ...grouping,
              dateBy: dateFor(properties, dateBy, layout),
              calendarRange,
              timelineZoom,
            },
          },
          AGENT_ORIGIN,
        );
        return text(
          `Created view “${view.name}” (id: ${view.id}).\n${viewLine(view, properties)}`,
        );
      },
    ),
  );
}
