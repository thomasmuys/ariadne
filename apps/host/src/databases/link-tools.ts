import {
  isLinkType,
  PageId,
  type DatabaseTable,
  type LinkWords,
  type Property,
  type RelationInput,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { PageError } from '../page-rows.ts';
import type { Databases } from './databases.ts';

/*
 * Relations and people for agents (#1139): what a relation links to in
 * words, the relation a new property makes, and the people a person
 * property can name.
 */

/**
 * The names query_database searches and sorts a table's relations and
 * people by; none when it neither searches nor sorts, or has no links.
 */
export function searchWords(
  databases: Databases,
  table: DatabaseTable,
  input: {
    search?: string | undefined;
    sorts?: readonly unknown[] | undefined;
  },
): LinkWords | undefined {
  if (!input.search && !input.sorts?.length) return undefined;
  if (!table.properties.some((p) => isLinkType(p.type))) return undefined;
  return databases.linkWords(table.rows);
}

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});

/** What add_property takes for a relation. */
export const RelationShape = {
  links_to: z
    .string()
    .max(100)
    .optional()
    .describe(
      'For a relation: tasks, pages (any page), or a database’s id for its rows.',
    ),
  two_way: z
    .boolean()
    .optional()
    .describe(
      'For a relation to a database: also add a property there that shows each link back.',
    ),
};

/** A relation's target from add_property's words. */
export function relationFrom(
  linksTo: string | undefined,
  twoWay: boolean | undefined,
): RelationInput | undefined {
  if (linksTo === undefined) {
    if (twoWay !== undefined)
      throw new PageError('Only a relation is two-way.');
    return undefined;
  }
  const to = linksTo.trim().toLowerCase();
  if (to === 'tasks' || to === 'pages') {
    if (twoWay)
      throw new PageError('Only a relation to a database is two-way.');
    return { to };
  }
  const id = PageId.safeParse(to);
  if (!id.success) {
    throw new PageError('links_to is tasks, pages or a database’s id.');
  }
  return { to: 'database', databaseId: id.data, twoWay: twoWay ?? false };
}

/** What a relation links to, in words: "; links to: rows of Books (two-way)". */
export function relationSummary(
  property: Property,
  titleOf: (id: string) => string,
): string {
  const target = property.options.relation;
  if (property.type !== 'relation' || !target) return '';
  if (target.to !== 'database') return `; links to: ${target.to}`;
  const pair = target.partnerId ? ', two-way' : '';
  return `; links to: rows of ${titleOf(target.databaseId)} (id: ${target.databaseId}${pair})`;
}

export const LINK_VALUES_HELP =
  'A relation takes a list of what it links: ids, or titles (a task also as T-12). A person takes a list of people: me, an identity’s name, or someone’s email address or Name <address> as list_people gives them.';

export function registerPeopleTool(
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
    'list_people',
    {
      title: 'List people',
      description:
        'List people a person property can name: you, your identities, and people from mail and calendar whose name or address holds every word of `search`. Each line gives what to put in a person property.',
      inputSchema: { search: z.string().max(200).optional() },
      annotations: { readOnlyHint: true },
    },
    guard(({ search }: { search?: string | undefined }) => {
      const people = databases.people(search);
      if (people.length === 0) return text('Nobody matches.');
      return text(
        people
          .map(
            (person) =>
              `- ${person.name}${person.detail && person.detail !== person.name ? ` (${person.detail})` : ''}: ${person.ref}`,
          )
          .join('\n'),
      );
    }),
  );
}
