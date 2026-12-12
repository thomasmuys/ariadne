import { CsvType, PageId, type CsvPreview } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ProjectRef } from '../../mcp-projects.ts';
import { AGENT_ORIGIN } from '../../origins.ts';
import type { Databases } from '../databases.ts';
import { findView } from '../view-tools.ts';

/*
 * CSV in and out for agents and the assistant (#914): a CSV text as a new
 * database, and a database or one of its views as CSV text.
 */

/** Most CSV characters a tool call takes or gives back. */
const MAX_TOOL_CSV = 200_000;

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});

type Guard = <A>(
  run: (args: A) => ReturnType<typeof text>,
) => (args: A) => ReturnType<typeof text>;

interface CsvToolContext {
  databases: Databases;
  guard: Guard;
  titleOf: (id: string) => string;
  scope: (ref: string | undefined) => { id: string } | undefined;
}

/** The columns an import made, in words. */
const columnsText = (preview: CsvPreview, types: readonly (CsvType | null)[]) =>
  preview.columns
    .slice(1)
    .map((column, at) => `${column.name} (${types[at] ?? 'left out'})`)
    .join(', ');

function importCsvTool(server: McpServer, ctx: CsvToolContext) {
  server.registerTool(
    'import_csv',
    {
      title: 'Import CSV',
      description: `Make a new database from CSV text: the first line names the columns, the first column becomes the rows' titles and every other column a property. Each column's type is guessed from its values (${CsvType.options.join(', ')}); give types to choose them, one per column after the first, null to leave one out. A value that doesn't fit its type is left empty. At most ${MAX_TOOL_CSV.toLocaleString('en-US')} characters. Returns the new database's id.`,
      inputSchema: {
        title: z.string().max(500),
        csv: z.string().max(MAX_TOOL_CSV),
        parent_id: PageId.optional(),
        project: ProjectRef.optional(),
        types: z.array(CsvType.nullable()).max(100).optional(),
      },
    },
    ctx.guard(
      (args: {
        title: string;
        csv: string;
        parent_id?: string | undefined;
        project?: string | undefined;
        types?: (CsvType | null)[] | undefined;
      }) => {
        const preview = ctx.databases.previewCsv(args.csv);
        const types =
          args.types ?? preview.columns.slice(1).map((column) => column.type);
        const made = ctx.databases.importCsv(
          {
            text: args.csv,
            title: args.title,
            parentId: args.parent_id ?? null,
            projectId: args.parent_id
              ? null
              : (ctx.scope(args.project)?.id ?? null),
            types,
          },
          AGENT_ORIGIN,
        );
        const emptied =
          made.emptied > 0
            ? ` ${made.emptied} ${made.emptied === 1 ? "value didn't fit its column's type and was" : "values didn't fit their column's type and were"} left empty.`
            : '';
        const leftOut =
          preview.leftOut > 0
            ? ` ${preview.leftOut} rows past the limit were left out.`
            : '';
        return text(
          `Made the database ${made.database.title} (id: ${made.database.id}) with ${made.rows} rows. Columns: ${columnsText(preview, types) || 'only the title'}.${emptied}${leftOut}`,
        );
      },
    ),
  );
}

function exportCsvTool(server: McpServer, ctx: CsvToolContext) {
  server.registerTool(
    'export_csv',
    {
      title: 'Export CSV',
      description: `A database's rows as CSV text: with view (its name or id), the rows that view shows in its order and its shown columns; without, every row and property. Values read as an import takes them back. Long exports are cut at ${MAX_TOOL_CSV.toLocaleString('en-US')} characters.`,
      inputSchema: { id: PageId, view: z.string().max(100).optional() },
      annotations: { readOnlyHint: true },
    },
    ctx.guard(({ id, view }: { id: string; view?: string | undefined }) => {
      const viewId =
        view === undefined ? undefined : findView(ctx.databases, id, view).id;
      const { text: csv } = ctx.databases.exportCsv({ databaseId: id, viewId });
      const cut =
        csv.length > MAX_TOOL_CSV
          ? `\n\n(Cut at ${MAX_TOOL_CSV.toLocaleString('en-US')} characters: query_database reads the rest.)`
          : '';
      return text(`${csv.slice(0, MAX_TOOL_CSV)}${cut}`);
    }),
  );
}

export function registerCsvTools(server: McpServer, ctx: CsvToolContext) {
  importCsvTool(server, ctx);
  exportCsvTool(server, ctx);
}
