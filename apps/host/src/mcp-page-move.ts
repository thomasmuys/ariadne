import { PageId, pagePlace } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { failure, text } from './mcp-answer.ts';
import type { ToolResult } from './mcp-answer.ts';
import { placeOf } from './mcp-page-place.ts';
import { ProjectRef } from './mcp-projects.ts';
import { AGENT_ORIGIN } from './origins.ts';
import type { PageStore } from './pages.ts';
import type { Project } from '@ariadne/contracts';

const MoveInput = {
  id: PageId,
  parent_id: PageId.optional(),
  project: ProjectRef.nullable().optional(),
  index: z.number().int().nonnegative().optional(),
  before_id: PageId.optional(),
  after_id: PageId.optional(),
};
type MoveArgs = z.infer<z.ZodObject<typeof MoveInput>>;

function siblingPlace(
  pages: PageStore,
  {
    id,
    siblingId,
    parent_id,
    target,
  }: {
    id: string;
    siblingId: string;
    parent_id: string | undefined;
    target: string | null | undefined;
  },
) {
  const others = pages.list().filter((p) => p.id !== id);
  const sibling = others.find((p) => p.id === siblingId);
  if (!sibling) return { error: 'Choose another live page as the sibling.' };
  if (
    (parent_id !== undefined && parent_id !== sibling.parentId) ||
    (target !== undefined &&
      (sibling.parentId !== null || sibling.projectId !== target))
  )
    return { error: 'The sibling is not in that destination.' };
  return pagePlace(others, sibling);
}

interface MoveActions {
  pages: PageStore;
  refuseUserOnly: (id: string) => void;
  scope: (ref: string | undefined) => Project | undefined;
  projectById: (id: string) => Project | undefined;
  guard: <A>(run: (args: A) => ToolResult) => (args: A) => ToolResult;
}

export function registerMovePage(
  server: McpServer,
  { pages, refuseUserOnly, scope, projectById, guard }: MoveActions,
) {
  server.registerTool(
    'move_page',
    {
      title: 'Move page',
      description:
        'Move a page and its subpages. Give parent_id to nest it, or project for the top level (null for no project). A zero-based index places it among its new siblings, otherwise it goes last. Alternatively give before_id or after_id to place it beside that page, which also supplies the destination.',
      inputSchema: MoveInput,
    },
    guard(
      ({ id, parent_id, project, index, before_id, after_id }: MoveArgs) => {
        refuseUserOnly(id);
        if (parent_id !== undefined && project !== undefined)
          return failure('Give either parent_id or project.');
        if (
          [before_id, after_id, index].filter((x) => x !== undefined).length > 1
        )
          return failure('Give only one of before_id, after_id or index.');
        const target =
          project === undefined || project === null
            ? project
            : scope(project)?.id;
        const siblingId = before_id ?? after_id;
        if (siblingId) {
          const place = siblingPlace(pages, {
            id,
            siblingId,
            parent_id,
            target,
          });
          if ('error' in place) return failure(place.error);
          pages.move(
            id,
            place.parentId,
            place.index + (after_id ? 1 : 0),
            AGENT_ORIGIN,
            place.projectId,
          );
        } else {
          if (parent_id === undefined && project === undefined)
            return failure('Give parent_id, project, before_id or after_id.');
          pages.move(
            id,
            parent_id ?? null,
            index ?? Number.MAX_SAFE_INTEGER,
            AGENT_ORIGIN,
            target,
          );
        }
        return text(`Page ${id} is now ${placeOf(pages, id, projectById)}.`);
      },
    ),
  );
}
