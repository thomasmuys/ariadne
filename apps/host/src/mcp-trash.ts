import { PageId, TRASH_DAYS } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type PageActions } from './mcp-page-create.ts';
import { placeOf } from './mcp-page-place.ts';
import { AGENT_ORIGIN } from './origins.ts';
import { text } from './mcp-answer.ts';
import { ProjectRef, projectName } from './mcp-projects.ts';

/**
 * Lets agents move pages to the trash. Emptying it stays with the user: it
 * cannot be undone.
 */
export function registerTrashTools(
  server: McpServer,
  { pages, guard, refuseUserOnly, projectById, scope }: PageActions,
): void {
  const home = (id: string | null) => {
    const project = id === null ? undefined : projectById(id);
    return project ? `, project: ${projectName(project)}` : '';
  };
  server.registerTool(
    'delete_page',
    {
      title: 'Delete page',
      description: `Move a page and every page inside it to the trash. The user can restore them from the trash in the app for ${TRASH_DAYS} days; after that they are deleted for good.`,
      inputSchema: { id: PageId },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    guard(({ id }: { id: string }) => {
      refuseUserOnly(id);
      const title = pages.list().find((page) => page.id === id)?.title;
      const inside = pages.delete(id, AGENT_ORIGIN).length - 1;
      const also =
        inside === 0
          ? ''
          : ` and ${inside === 1 ? 'one page' : `${inside} pages`} inside it`;
      return text(`Moved “${title || 'Untitled'}”${also} to the trash.`);
    }),
  );

  server.registerTool(
    'list_trash',
    {
      title: 'List trashed pages',
      description:
        'Pages in the trash, newest first. Each entry includes all its subpages. Give a project to list only its pages, and offset to continue.',
      inputSchema: {
        offset: z.number().int().nonnegative().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        project: ProjectRef.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(
      ({
        offset = 0,
        limit = 50,
        project,
      }: {
        offset?: number | undefined;
        limit?: number | undefined;
        project?: string | undefined;
      }) => {
        const only = scope(project);
        const entries = pages.trash
          .list()
          .filter((page) => !only || page.projectId === only.id);
        if (!entries.length)
          return text(
            only
              ? `The trash has no pages from ${projectName(only)}.`
              : 'The page trash is empty.',
          );
        const lines = entries
          .slice(offset, offset + limit)
          .map(
            (page) =>
              `- ${page.title || 'Untitled'} (id: ${page.id}, trashed: ${page.trashedAt}, subpages: ${page.subpages}${home(page.projectId)})`,
          );
        if (offset + limit < entries.length)
          lines.push(`More pages available with offset ${offset + limit}.`);
        return text(lines.join('\n') || 'No more trashed pages.');
      },
    ),
  );

  server.registerTool(
    'restore_page',
    {
      title: 'Restore page from trash',
      description:
        'Restore a page from list_trash with its subpages and history. It returns to its former parent if available, otherwise to the top level.',
      inputSchema: { id: PageId },
    },
    guard(({ id }: { id: string }) => {
      refuseUserOnly(id);
      const restored = pages.trash.untrash(id, AGENT_ORIGIN);
      return text(
        `Restored page ${id} ${placeOf(pages, id, projectById)}. Subpages restored: ${restored.length - 1}.`,
      );
    }),
  );
}
