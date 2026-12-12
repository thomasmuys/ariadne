import {
  hasChoices,
  NUMBER_FORMATS,
  PageId,
  PROPERTY_TYPE_NAMES,
  PropertyName,
  PropertyType,
  propertyValueText,
  type DatabaseRow,
  type LinkWords,
  type Page,
  type Property,
} from '@ariadne/contracts';
import { queryRows, today } from '@ariadne/database';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type * as Y from 'yjs';
import { z } from 'zod';
import { ProjectRef } from '../mcp-projects.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import { PageError } from '../page-rows.ts';
import type { PageStore } from '../pages.ts';
import type { Databases, NewRow } from './databases.ts';
import { readFrontMatter } from './front-matter.ts';
import {
  LINK_VALUES_HELP,
  registerPeopleTool,
  RelationShape,
  relationFrom,
  searchWords,
} from './link-tools.ts';
import { QueryShape, totalsText, type QueryInput } from './query-input.ts';
import { findProperty, type InputValue } from './row-input.ts';
import { describe } from './property-words.ts';
import { rollupFrom, RollupShape, type RollupArgs } from './rollup-tools.ts';
import { createViewTool, queryFor, viewLine } from './view-tools.ts';

/*
 * Databases for agents and the assistant (#935): list and read them, query
 * their rows a page at a time, add and change rows in bulk, and add,
 * change and delete properties. Every write goes through the same stores
 * as the app's own, so views update at once and History keeps it.
 */

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});

/** A property's value as a tool takes it. */
const Input = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
  z.array(z.string().max(100)).max(100),
  z.null(),
]);
const Values = z
  .record(z.string().max(100), Input)
  .refine((values) => Object.keys(values).length <= 100, {
    error: 'Give at most 100 properties.',
  });

const VALUES_HELP = `Values go by property name: text, a number, true or false for a checkbox, an option name for a select or status (new names are added as options), a list of option names for a multi-select, a date as 2026-12-31, 2026-12-31 14:30, or two with → between for a range, and null to clear one. ${LINK_VALUES_HELP}`;

export interface DatabaseToolsOptions {
  pages: PageStore;
  databases: Databases;
  /** Markdown as blocks, as create_page reads it. */
  blocks: (markdown: string) => (Y.XmlElement | Y.XmlText)[];
  /** Turns expected failures into answers for the model. */
  guard: <A>(
    run: (args: A) => ReturnType<typeof text>,
  ) => (args: A) => ReturnType<typeof text>;
}

/** A row in one line: its title, id and the values it has. */
function rowLine(
  row: DatabaseRow,
  properties: readonly Property[],
  words: LinkWords,
): string {
  const values = properties
    .map(
      (p) => [p.name, propertyValueText(p, row.values[p.id], words)] as const,
    )
    .filter(([, value]) => value !== '')
    .map(([name, value]) => `${name}: ${value}`);
  const title = row.title || 'Untitled';
  return `- ${title} (id: ${row.id})${values.length > 0 ? ` | ${values.join(' | ')}` : ''}`;
}

/** The databases of the workspace, or of one project. */
function databasesIn(pages: Page[], projectId: string | undefined): Page[] {
  return pages.filter(
    (page) =>
      page.isDatabase &&
      (projectId === undefined || page.projectId === projectId),
  );
}

/**
 * Makes a page inside a database a row, with its values, and returns the
 * row's id; undefined when the parent is no database, for an ordinary page.
 */
export function createRow(
  stores: Pick<DatabaseToolsOptions, 'pages' | 'databases'> | undefined,
  {
    parentId,
    title,
    content,
  }: {
    parentId: string | undefined;
    title: string;
    content: () => Pick<NewRow, 'values' | 'blocks'>;
  },
): string | undefined {
  if (!stores || !parentId || !stores.pages.databases.is(parentId)) {
    return undefined;
  }
  const [id] = stores.databases.addRows(
    parentId,
    [{ title, ...content() }],
    AGENT_ORIGIN,
  );
  if (id === undefined) throw new Error('The database added no row.');
  return id;
}

/** A row's front matter and blocks, from its Markdown. */
export function rowContent(
  markdown: string | undefined,
  given: Readonly<Record<string, InputValue>> | undefined,
  blocks: DatabaseToolsOptions['blocks'],
): Pick<NewRow, 'values' | 'blocks'> {
  const front = markdown === undefined ? undefined : readFrontMatter(markdown);
  const body = front ? front.body : markdown;
  return {
    // Values given by name win over the front matter's.
    values: { ...Object.fromEntries(front?.fields ?? []), ...given },
    blocks: body?.trim() ? blocks(body) : [],
  };
}

/** What each database tool works with. */
interface ToolContext extends DatabaseToolsOptions {
  /** The project an agent named, or undefined for the whole workspace. */
  scope: (ref: string | undefined) => { id: string } | undefined;
  titleOf: (id: string) => string;
}

export function registerDatabaseTools(
  server: McpServer,
  options: DatabaseToolsOptions,
  scope: ToolContext['scope'],
): void {
  const titleOf = (id: string) =>
    options.pages.list().find((page) => page.id === id)?.title || 'Untitled';
  const context = { ...options, scope, titleOf };
  for (const register of [
    listDatabases,
    getDatabase,
    queryDatabase,
    addRows,
    updateRows,
    addProperty,
    changeProperty,
    deleteProperty,
    createViewTool,
  ]) {
    register(server, context);
  }
  registerPeopleTool(server, context);
}

function listDatabases(
  server: McpServer,
  { pages, databases, guard, scope }: ToolContext,
): void {
  server.registerTool(
    'list_databases',
    {
      title: 'List databases',
      description:
        'List the databases: pages whose subpages are rows with properties. Gives each id, its number of rows and properties. Give a project to list only its databases.',
      inputSchema: { project: ProjectRef.optional() },
      annotations: { readOnlyHint: true },
    },
    guard(({ project }: { project?: string | undefined }) => {
      const found = databasesIn(pages.list(), scope(project)?.id);
      if (found.length === 0) return text('There are no databases yet.');
      return text(
        found
          .map((page) => {
            const { properties, rows } = databases.table(page.id);
            return `- ${page.title || 'Untitled'} (id: ${page.id}): ${rows.length} rows, ${properties.length} properties`;
          })
          .join('\n'),
      );
    }),
  );
}

function getDatabase(
  server: McpServer,
  { databases, guard, titleOf }: ToolContext,
): void {
  server.registerTool(
    'get_database',
    {
      title: 'Get database',
      description:
        'Read a database’s properties: each name, type, options and id, how many rows it has, and its views with what each shows. Read its rows with query_database. A row reads as a page with read_page, its properties as front matter at the top.',
      inputSchema: { id: PageId },
      annotations: { readOnlyHint: true },
    },
    guard(({ id }: { id: string }) => {
      const { properties, rows } = databases.table(id);
      // Makes the first view if it has none, as opening the database would.
      const views = databases.views.list(id);
      return text(
        `# ${titleOf(id)}\n\n${rows.length} rows.\n\nProperties:\n${properties.map((p) => describe(p, titleOf, properties, databases)).join('\n') || 'None yet; add one with add_property.'}\n\nViews:\n${views.map((view) => viewLine(view, properties)).join('\n')}`,
      );
    }),
  );
}

function queryDatabase(
  server: McpServer,
  { databases, guard, titleOf }: ToolContext,
): void {
  server.registerTool(
    'query_database',
    {
      title: 'Query database',
      description:
        'Read a database’s rows with their values, a page at a time (25 by default, at most 100), as a view of it would show them. `filter` keeps rows passing its items joined with `and` or `or`; an item is a condition `{property, operator, value}` (a property’s name or id, or `title`) or a group `{join, conditions}`. Operators by type: text, URL, email, phone and title take is, is_not, contains, does_not_contain, starts_with, ends_with; number and ID is, is_not, greater_than, less_than, at_least, at_most; select and status is, is_not (an option’s name); multi-select contains, does_not_contain; relation contains, does_not_contain (an id it links); person contains, does_not_contain (me, or a person as list_people gives them); checkbox is true or false; date, created and edited time is, before, after, on_or_before, on_or_after (a day as 2026-12-31, or today, tomorrow, yesterday, one_week_ago, one_week_from_now, one_month_ago, one_month_from_now) and is_within (past_week, past_month, past_year, next_week, next_month, next_year); created and edited by is, is_not (you, assistant or agent). Every type people set also takes is_empty and is_not_empty, without a value. `sorts` order by several properties, the first deciding first; empty values go last. `search` keeps rows with every word in their title or values. `calculate` totals the matching rows: count, empty, filled, percent_empty, percent_filled, unique, and for numbers sum, average, median, min, max, range, for dates min, max, range, for checkboxes checked, unchecked, percent_checked. `view` (a view’s name or id) starts from that view’s filter and sorts; a filter or sorts given replace the view’s. The answer says the offset of the next page.',
      inputSchema: {
        id: PageId,
        ...QueryShape,
        view: z.string().max(100).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(
      ({
        id,
        limit = 25,
        offset = 0,
        ...input
      }: QueryInput & {
        id: string;
        view?: string | undefined;
        limit?: number | undefined;
        offset?: number | undefined;
      }) => {
        const table = databases.table(id);
        const now = today();
        const found = queryRows(
          table,
          queryFor(databases, { id, properties: table.properties }, input, now),
          { now, words: searchWords(databases, table, input) },
        );
        const totals = input.calculate
          ? `\n\n${totalsText(table.properties, found, input.calculate)}`
          : '';
        const shown = found.slice(offset, offset + limit);
        const words = databases.linkWords(shown);
        if (shown.length === 0) {
          return text(
            (found.length === 0
              ? `No rows of ${titleOf(id)} match.`
              : `${titleOf(id)} has ${found.length} matching rows; none from offset ${offset}.`) +
              totals,
          );
        }
        const end = offset + shown.length;
        const more = end < found.length ? ` Next page: offset ${end}.` : '';
        return text(
          `Rows ${offset + 1} to ${end} of ${found.length} in ${titleOf(id)}.${more}\n\n${shown
            .map((row) => rowLine(row, table.properties, words))
            .join('\n')}${totals}`,
        );
      },
    ),
  );
}

function addRows(
  server: McpServer,
  { databases, blocks, guard, titleOf }: ToolContext,
): void {
  server.registerTool(
    'add_rows',
    {
      title: 'Add rows',
      description: `Add up to 50 rows at the end of a database, each a page with a title, values and optional Markdown content (as create_page takes it). Markdown may start with front matter (lines of Name: value between --- lines), as read_page shows a row. ${VALUES_HELP} A bad value adds no row at all. Returns the new ids.`,
      inputSchema: {
        database_id: PageId,
        rows: z
          .array(
            z.object({
              title: z.string().max(500),
              properties: Values.optional(),
              markdown: z.string().max(200_000).optional(),
            }),
          )
          .min(1)
          .max(50),
      },
    },
    guard(
      ({
        database_id,
        rows,
      }: {
        database_id: string;
        rows: {
          title: string;
          properties?: Record<string, InputValue> | undefined;
          markdown?: string | undefined;
        }[];
      }) => {
        const ids = databases.addRows(
          database_id,
          rows.map((row) => ({
            title: row.title,
            ...rowContent(row.markdown, row.properties, blocks),
          })),
          AGENT_ORIGIN,
        );
        return text(
          `Added ${ids.length} ${ids.length === 1 ? 'row' : 'rows'} to ${titleOf(database_id)}:\n${ids
            .map((id) => `- ${titleOf(id)} (id: ${id})`)
            .join('\n')}`,
        );
      },
    ),
  );
}

function updateRows(
  server: McpServer,
  { pages, databases, guard }: ToolContext,
): void {
  server.registerTool(
    'update_rows',
    {
      title: 'Update rows',
      description: `Change the title and values of up to 100 rows of one database in one call; values left out stay as they are. ${VALUES_HELP} A bad value changes no row at all.`,
      inputSchema: {
        rows: z
          .array(
            z.object({
              id: PageId,
              title: z.string().max(500).optional(),
              properties: Values.optional(),
            }),
          )
          .min(1)
          .max(100),
      },
    },
    guard(
      ({
        rows,
      }: {
        rows: {
          id: string;
          title?: string | undefined;
          properties?: Record<string, InputValue> | undefined;
        }[];
      }) => {
        const valued = rows.filter(
          (row) => Object.keys(row.properties ?? {}).length > 0,
        );
        // Values first: a bad one changes nothing, titles included.
        if (valued.length > 0) {
          databases.rows.setInput(
            valued.map((row) => ({
              rowId: row.id,
              values: row.properties ?? {},
            })),
            { origin: AGENT_ORIGIN },
          );
        }
        for (const row of rows) {
          if (row.title !== undefined)
            pages.rename(row.id, row.title, AGENT_ORIGIN);
        }
        return text(
          `Updated ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}.`,
        );
      },
    ),
  );
}

function addProperty(
  server: McpServer,
  { databases, guard, titleOf }: ToolContext,
): void {
  server.registerTool(
    'add_property',
    {
      title: 'Add property',
      description:
        'Add a property at the end of a database’s properties. Types: text, number, select, multiSelect, status, date, checkbox, url, email, phone, relation, person, rollup, createdTime, editedTime, createdBy, editedBy, id. A select or multi-select can start with options; a number can have a format; a relation needs links_to, and to a database can be two_way; a rollup sums up what a relation links and needs rollup_relation, rollup_property and rollup_function.',
      inputSchema: {
        database_id: PageId,
        name: PropertyName,
        type: PropertyType,
        options: z.array(z.string().max(100)).max(100).optional(),
        number_format: z.enum(NUMBER_FORMATS).optional(),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
        ...RelationShape,
        ...RollupShape,
      },
    },
    guard(
      ({
        database_id,
        name,
        type,
        options,
        number_format,
        currency,
        links_to,
        two_way,
        ...rollup
      }: RollupArgs & {
        links_to?: string | undefined;
        two_way?: boolean | undefined;
        database_id: string;
        name: string;
        type: PropertyType;
        options?: string[] | undefined;
        number_format?: (typeof NUMBER_FORMATS)[number] | undefined;
        currency?: string | undefined;
      }) => {
        if ((number_format || currency) && type !== 'number') {
          throw new PageError('Only a number has a format.');
        }
        if (options?.length && !hasChoices(type)) {
          throw new PageError(
            `A ${PROPERTY_TYPE_NAMES[type]} property has no options.`,
          );
        }
        const property = databases.rows.addProperty(
          database_id,
          {
            name,
            type,
            options: {
              ...(number_format ? { numberFormat: number_format } : {}),
              ...(currency ? { currency } : {}),
            },
            choices: options,
            relation: relationFrom(links_to, two_way),
            rollup: rollupFrom(
              rollup,
              databases.propertiesOf(database_id),
              (id) => databases.propertiesOf(id),
            ),
          },
          AGENT_ORIGIN,
        );
        return text(
          `Added ${property.name} to ${titleOf(database_id)} (id: ${property.id}).`,
        );
      },
    ),
  );
}

function changeProperty(
  server: McpServer,
  { databases, guard, titleOf }: ToolContext,
): void {
  server.registerTool(
    'change_property',
    {
      title: 'Change property',
      description:
        'Rename a database’s property, change its type (values that fit carry over; the answer says how many could not), a number’s format, or what a rollup reads and does. Name the property by its name or id.',
      inputSchema: {
        database_id: PageId,
        property: z.string().max(100),
        name: PropertyName.optional(),
        type: PropertyType.optional(),
        number_format: z.enum(NUMBER_FORMATS).optional(),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
        ...RollupShape,
      },
    },
    guard(
      ({
        database_id,
        property: ref,
        name,
        type,
        number_format,
        currency,
        ...rollup
      }: RollupArgs & {
        database_id: string;
        property: string;
        name?: string | undefined;
        type?: PropertyType | undefined;
        number_format?: (typeof NUMBER_FORMATS)[number] | undefined;
        currency?: string | undefined;
      }) => {
        const properties = databases.propertiesOf(database_id);
        const property = findProperty(properties, ref);
        const format = number_format || currency;
        const set = rollupFrom(
          rollup,
          properties,
          (id) => databases.propertiesOf(id),
          property.options.rollup,
        );
        const { property: changed, lost } = databases.properties.change(
          property.id,
          {
            name,
            type,
            ...(format
              ? {
                  options: {
                    ...(number_format ? { numberFormat: number_format } : {}),
                    ...(currency ? { currency } : {}),
                  },
                }
              : {}),
            ...(set ? { rollup: set } : {}),
          },
          AGENT_ORIGIN,
        );
        const losing =
          lost > 0
            ? ` ${lost} ${lost === 1 ? 'row’s value' : 'rows’ values'} did not fit the new type and were cleared.`
            : '';
        return text(
          `Changed ${property.name}: now ${describe(changed, titleOf, properties, databases).slice(2)}.${losing}`,
        );
      },
    ),
  );
}

function deleteProperty(
  server: McpServer,
  { databases, guard, titleOf }: ToolContext,
): void {
  server.registerTool(
    'delete_property',
    {
      title: 'Delete property',
      description:
        'Delete a property from a database and its value from every row. Name it by its name or id.',
      inputSchema: { database_id: PageId, property: z.string().max(100) },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    guard(
      ({
        database_id,
        property: ref,
      }: {
        database_id: string;
        property: string;
      }) => {
        const { properties } = databases.table(database_id);
        const property = findProperty(properties, ref);
        const { values } = databases.properties.delete(
          property.id,
          AGENT_ORIGIN,
        );
        return text(
          `Deleted ${property.name} from ${titleOf(database_id)}, with its values in ${values.length} ${values.length === 1 ? 'row' : 'rows'}.`,
        );
      },
    ),
  );
}
