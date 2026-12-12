import {
  SavedViewName,
  SavedViewSettings,
  type SavedView,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ProjectRef } from '../../mcp-projects.ts';
import type { PlanningTools } from './planning.ts';
import { text } from './text.ts';

const Create = {
  project: ProjectRef.optional(),
  name: SavedViewName,
  layout: SavedViewSettings.shape.layout,
  filters: SavedViewSettings.shape.filters
    .partial()
    .optional()
    .describe(
      'Use ids for label and epic, a sprint id, current or none for sprint, or any for no filter. Default sort is manual.',
    ),
  table: SavedViewSettings.shape.table.optional(),
};
type ViewArgs = z.infer<z.ZodObject<typeof Create>>;

function line(view: SavedView): string {
  return `${view.name} (id: ${view.id}, project: ${view.projectId ?? 'all tasks'}) ${JSON.stringify(view.settings)}`;
}

export function registerViews(
  server: McpServer,
  { tasks, scope, origin, guard }: PlanningTools,
): void {
  server.registerTool(
    'list_saved_views',
    {
      description:
        'List saved task views and their settings, optionally in just one project.',
      inputSchema: { project: ProjectRef.optional() },
      annotations: { readOnlyHint: true },
    },
    guard(({ project }: { project?: string | undefined }) => {
      const owner = scope(project);
      const views = tasks.views
        .list()
        .filter((v) => !owner || v.projectId === owner.id);
      return text(views.map(line).join('\n') || 'No saved task views yet.');
    }),
  );
  server.registerTool(
    'create_saved_view',
    {
      description:
        'Save a named task view as a tab for a project, or for all tasks when project is omitted. Copy filters and table settings from list_saved_views or omit them for defaults.',
      inputSchema: Create,
    },
    guard(({ project, name, layout, filters, table }: ViewArgs) => {
      const settings = SavedViewSettings.parse({
        layout,
        filters: {
          priority: 'any',
          due: 'any',
          label: 'any',
          epic: 'any',
          sprint: 'any',
          field: 'any',
          sort: 'manual',
          group: 'none',
          ...filters,
        },
        table: table ?? { order: [], hidden: [] },
      });
      return text(
        line(
          tasks.views.create(
            { name, projectId: scope(project)?.id ?? null, settings },
            origin,
          ),
        ),
      );
    }),
  );
}
