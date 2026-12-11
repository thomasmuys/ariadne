import {
  DatabaseViewName,
  DEFAULT_VIEW_SETTINGS,
  PageId,
  TITLE_FIELD,
  type DatabaseQuery,
  type DatabaseView,
  type Property,
} from '@ariadne/contracts';
import { today } from '@ariadne/database';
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
  const { filter, sorts, hidden } = view.settings;
  const conditions = filter.items.reduce(
    (count, item) =>
      count + ('conditions' in item ? item.conditions.length : 1),
    0,
  );
  const parts = [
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
function findView(databases: Databases, id: string, ref: string): DatabaseView {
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
        'Save a view of a database: a tab above its rows with its own filter and sorts, as query_database takes them, and the properties it hides. The view shows as a table. Returns its id; read its rows with query_database and `view`.',
      inputSchema: {
        database_id: PageId,
        name: z.string().max(60),
        filter: QueryShape.filter,
        sorts: QueryShape.sorts,
        hide: z.array(z.string().max(100)).max(100).optional(),
      },
    },
    guard(
      ({
        database_id: id,
        name,
        hide = [],
        ...input
      }: Pick<QueryInput, 'filter' | 'sorts'> & {
        database_id: string;
        name: string;
        hide?: string[] | undefined;
      }) => {
        const named = DatabaseViewName.safeParse(name);
        if (!named.success) throw new PageError('Give the view a name.');
        const { properties } = databases.table(id);
        const query = resolveQuery(properties, input, today());
        const view = databases.views.create(
          id,
          {
            name: named.data,
            settings: {
              ...DEFAULT_VIEW_SETTINGS,
              filter: query.filter ?? DEFAULT_VIEW_SETTINGS.filter,
              sorts: query.sorts ?? [],
              hidden: hide.map((ref) => findProperty(properties, ref).id),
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
