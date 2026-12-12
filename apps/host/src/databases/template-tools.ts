import { PageId, type RowTemplates } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AGENT_ORIGIN } from '../origins.ts';
import { PageError } from '../page-rows.ts';
import type { Databases, NewRow } from './databases.ts';
import { sameName, type InputValue } from './row-input.ts';
import { Values, VALUES_HELP } from './tool-values.ts';

/*
 * Row templates and database copies for agents and the assistant (#914):
 * make a template, start a row from one, choose the default New starts
 * from, and duplicate a database. get_database lists the templates; a
 * template reads and changes as a page, its properties as front matter,
 * like a row.
 */

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});

type Guard = <A>(
  run: (args: A) => ReturnType<typeof text>,
) => (args: A) => ReturnType<typeof text>;

interface TemplateToolContext {
  databases: Databases;
  guard: Guard;
  titleOf: (id: string) => string;
  /** A row's values and blocks from its Markdown and values by name. */
  content: (
    markdown: string | undefined,
    values: Record<string, InputValue> | undefined,
  ) => Pick<NewRow, 'values' | 'blocks'>;
}

const TemplateRef = z
  .string()
  .max(500)
  .describe('A template’s id or title, as get_database lists them.');

/** The template `ref` names among `listed`, by id or title. */
function findTemplate(listed: RowTemplates, ref: string): string {
  const found =
    listed.templates.find((t) => t.id === ref) ??
    listed.templates.find((t) => sameName(t.title || 'Untitled', ref));
  if (!found) {
    throw new PageError(
      `This database has no template ${ref}. get_database lists its templates.`,
    );
  }
  return found.id;
}

/** The templates in lines for get_database. */
export function templateLines(listed: RowTemplates): string {
  if (listed.templates.length === 0) {
    return 'None yet; make one with create_template.';
  }
  return listed.templates
    .map(
      (t) =>
        `- ${t.title || 'Untitled'} (id: ${t.id})${t.id === listed.defaultId ? ', the default' : ''}`,
    )
    .join('\n');
}

function createTemplate(server: McpServer, ctx: TemplateToolContext): void {
  server.registerTool(
    'create_template',
    {
      title: 'Create row template',
      description: `Add a row template to a database: a title, values and Markdown content (as add_rows takes them) that new rows start from. Templates are not rows: queries and views leave them out. With make_default, New in the app starts every row from it. ${VALUES_HELP} Returns its id.`,
      inputSchema: {
        database_id: PageId,
        title: z.string().max(500),
        properties: Values.optional(),
        markdown: z.string().max(200_000).optional(),
        make_default: z.boolean().optional(),
      },
    },
    ctx.guard(
      (args: {
        database_id: string;
        title: string;
        properties?: Record<string, InputValue> | undefined;
        markdown?: string | undefined;
        make_default?: boolean | undefined;
      }) => {
        const { databases } = ctx;
        const [id] = databases.addRows(
          args.database_id,
          [
            {
              title: args.title,
              ...ctx.content(args.markdown, args.properties),
            },
          ],
          AGENT_ORIGIN,
          { asTemplate: true },
        );
        if (id === undefined) throw new PageError('No template was added.');
        if (args.make_default) {
          databases.templates.setDefault(args.database_id, id);
        }
        return text(
          `Added the template ${args.title || 'Untitled'} (id: ${id}) to ${ctx.titleOf(args.database_id)}${args.make_default ? ', as its default' : ''}.`,
        );
      },
    ),
  );
}

function newRowFromTemplate(server: McpServer, ctx: TemplateToolContext) {
  server.registerTool(
    'add_row_from_template',
    {
      title: 'Add row from template',
      description:
        'Add a row at the end of a database as a copy of one of its templates: its title, icon, content and values. Without a template, the database’s default one (an empty row when it has none). Change the row afterwards with update_rows and the page tools. Returns its id.',
      inputSchema: {
        database_id: PageId,
        template: TemplateRef.optional(),
        title: z.string().max(500).optional(),
      },
    },
    ctx.guard(
      ({
        database_id,
        template,
        title,
      }: {
        database_id: string;
        template?: string | undefined;
        title?: string | undefined;
      }) => {
        const { templates } = ctx.databases;
        const id =
          template === undefined
            ? undefined
            : findTemplate(templates.list(database_id), template);
        const row = templates.newRow(database_id, id, AGENT_ORIGIN, title);
        return text(
          `Added ${row.title || 'Untitled'} (id: ${row.id}) to ${ctx.titleOf(database_id)}.`,
        );
      },
    ),
  );
}

function setDefaultTemplate(server: McpServer, ctx: TemplateToolContext) {
  server.registerTool(
    'set_default_template',
    {
      title: 'Set default template',
      description:
        'Choose the template New in the app starts each row of a database from, or null for empty rows.',
      inputSchema: { database_id: PageId, template: TemplateRef.nullable() },
    },
    ctx.guard(
      ({
        database_id,
        template,
      }: {
        database_id: string;
        template: string | null;
      }) => {
        const { templates } = ctx.databases;
        const id =
          template === null
            ? null
            : findTemplate(templates.list(database_id), template);
        templates.setDefault(database_id, id);
        return text(
          id === null
            ? `New rows of ${ctx.titleOf(database_id)} start empty now.`
            : `New rows of ${ctx.titleOf(database_id)} start from ${ctx.titleOf(id)} now.`,
        );
      },
    ),
  );
}

function duplicateDatabase(server: McpServer, ctx: TemplateToolContext) {
  server.registerTool(
    'duplicate_database',
    {
      title: 'Duplicate database',
      description:
        'Copy a database right after it: its content, properties, views and row templates, and with with_rows its rows and their values too. Relations to its own rows link the copies. Returns the copy’s id.',
      inputSchema: { id: PageId, with_rows: z.boolean() },
    },
    ctx.guard(({ id, with_rows }: { id: string; with_rows: boolean }) => {
      const copy = ctx.databases.duplicate(id, with_rows, AGENT_ORIGIN);
      return text(
        `Copied ${ctx.titleOf(id)}${with_rows ? ' with its rows' : ' without its rows'} as ${copy.title} (id: ${copy.id}).`,
      );
    }),
  );
}

export function registerTemplateTools(
  server: McpServer,
  ctx: TemplateToolContext,
): void {
  createTemplate(server, ctx);
  newRowFromTemplate(server, ctx);
  setDefaultTemplate(server, ctx);
  duplicateDatabase(server, ctx);
}
