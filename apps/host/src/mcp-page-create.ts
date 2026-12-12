import type { TaskStore } from './tasks/store.ts';
import { PageId, type Page, type Project } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type * as Y from 'yjs';
import { z } from 'zod';
import type { Databases } from './databases/databases.ts';
import { createRow, rowContent } from './databases/mcp.ts';
import { failure, text, type ToolResult } from './mcp-answer.ts';
import { ProjectRef, projectName } from './mcp-projects.ts';
import { AGENT_ORIGIN } from './origins.ts';
import type { PageStore } from './pages.ts';

/** Most Markdown one call may add to a page. */
export const MAX_MARKDOWN = 200_000;

/** Most pages one answer names when a title fits several. */
const MAX_NAMED = 10;

/**
 * A page an agent names: its id, or its title when no other page has it.
 * Models often know a page by its title alone, and an id they misremember
 * must not quietly become "no parent".
 */
const ParentRef = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .describe(
    'The parent page: its id, or its title (any case) when no other page has it',
  );

/** The page `ref` names, or why there is none: a missing or unclear name. */
function findPage(
  all: readonly Page[],
  ref: string,
  isDatabase: (id: string) => boolean,
): { page: Page } | { error: string } {
  const wanted = ref;
  const byId = all.find((page) => page.id === wanted);
  if (byId) return { page: byId };
  const lower = wanted.toLowerCase();
  const matching = all.filter(
    (page) => (page.title || 'Untitled').trim().toLowerCase() === lower,
  );
  // A database's rows rarely are what a title means: prefer other pages.
  const pagesOnly = matching.filter(
    (page) => page.parentId === null || !isDatabase(page.parentId),
  );
  const titled = pagesOnly.length > 0 ? pagesOnly : matching;
  const [only] = titled;
  if (only && titled.length === 1) return { page: only };
  if (titled.length === 0)
    return {
      error: `No page has the id or title “${wanted}” (it may be in the trash). list_pages and search_pages find it.`,
    };
  const byIdOf = new Map(all.map((page) => [page.id, page]));
  const lines = titled.slice(0, MAX_NAMED).map((page) => {
    const parent =
      page.parentId === null ? undefined : byIdOf.get(page.parentId);
    const where = !parent
      ? 'at the top level'
      : isDatabase(parent.id)
        ? `a row of “${parent.title || 'Untitled'}”`
        : `inside “${parent.title || 'Untitled'}”`;
    return `- ${page.title || 'Untitled'} ${where} (id: ${page.id})`;
  });
  const left = titled.length - lines.length;
  const more = left > 0 ? `\n…and ${left} more.` : '';
  return {
    error: `${titled.length} pages are called “${wanted}”. Give the id of the one you mean:\n${lines.join('\n')}${more}`,
  };
}

/**
 * Where a page is, as the store has it now, for answers that confirm a
 * change: the model reads this rather than assume its request was followed.
 */
function placeOf(
  pages: PageStore,
  id: string,
  project: (id: string) => Project | undefined,
): string {
  const all = pages.list();
  const page = all.find((p) => p.id === id);
  if (!page) return 'nowhere: it is gone';
  if (page.parentId !== null) {
    const parent = all.find((p) => p.id === page.parentId);
    const title = parent?.title || 'Untitled';
    return pages.databases.is(page.parentId)
      ? `as a row of the database “${title}” (id: ${page.parentId})`
      : `inside “${title}” (id: ${page.parentId})`;
  }
  const home = page.projectId === null ? undefined : project(page.projectId);
  return home
    ? `at the top level of ${projectName(home)}`
    : 'at the top level of the workspace';
}

interface CreateArgs {
  title: string;
  parent_id?: string | undefined;
  markdown?: string | undefined;
  project?: string | undefined;
}

interface PageActions {
  pages: PageStore;
  tasks: TaskStore;
  refuseUserOnly: (id: string) => void;
  databases: Databases | undefined;
  scope: (ref: string | undefined) => Project | undefined;
  projectById: (id: string) => Project | undefined;
  guard: <A>(run: (args: A) => ToolResult) => (args: A) => ToolResult;
  toBlocks: (markdown: string) => Y.XmlElement[];
  change: (id: string, edit: (doc: Y.Doc) => void) => void;
}

/** Page actions shared by the assistant and agents. */
export function registerPageActions(server: McpServer, actions: PageActions) {
  const { pages, tasks, refuseUserOnly, databases, scope, projectById, guard } =
    actions;
  registerCreatePageTool(server, actions);
  server.registerTool(
    'rename_page',
    {
      title: 'Rename page',
      description: 'Change a page title.',
      inputSchema: { id: PageId, title: z.string().max(500) },
    },
    guard(({ id, title }: { id: string; title: string }) => {
      refuseUserOnly(id);
      const page = pages.rename(id, title, AGENT_ORIGIN);
      return text(`Renamed to “${page.title}”.`);
    }),
  );

  server.registerTool(
    'duplicate_page',
    {
      title: 'Duplicate page',
      description:
        'Copy a page beside the original, including its subpages and fresh copies of the tasks mentioned in them.',
      inputSchema: { id: PageId },
    },
    guard(({ id }: { id: string }) => {
      refuseUserOnly(id);
      const { page, undo } = pages.copies.duplicate(
        id,
        tasks,
        databases?.rows,
        AGENT_ORIGIN,
      );
      return text(
        `Created “${page.title}” (id: ${page.id}), ${placeOf(pages, page.id, projectById)}. Tasks copied: ${undo.tasks.length}.`,
      );
    }),
  );

  server.registerTool(
    'move_page',
    {
      title: 'Move page',
      description:
        'Move a page and its subpages. Give parent_id to nest it, or project for the top level (null for no project). A zero-based index places it among its new siblings, otherwise it goes last.',
      inputSchema: {
        id: PageId,
        parent_id: PageId.optional(),
        project: ProjectRef.nullable().optional(),
        index: z.number().int().nonnegative().optional(),
      },
    },
    guard(
      ({
        id,
        parent_id,
        project,
        index,
      }: {
        id: string;
        parent_id?: string | undefined;
        project?: string | null | undefined;
        index?: number | undefined;
      }) => {
        refuseUserOnly(id);
        if ((parent_id === undefined) === (project === undefined))
          return failure('Give either parent_id or project.');
        const target =
          project === null || project === undefined ? null : scope(project)?.id;
        pages.move(
          id,
          parent_id ?? null,
          index ?? Number.MAX_SAFE_INTEGER,
          AGENT_ORIGIN,
          target,
        );
        return text(`Page ${id} is now ${placeOf(pages, id, projectById)}.`);
      },
    ),
  );
}

function registerCreatePageTool(
  server: McpServer,
  {
    pages,
    databases,
    scope,
    projectById,
    guard,
    toBlocks,
    change,
  }: PageActions,
) {
  server.registerTool(
    'create_page',
    {
      title: 'Create page',
      description:
        "Create a page, at the top level or inside a parent page, optionally with Markdown content (the same Markdown as append_to_page). To put it inside another page, give parent_id that page's id (or its title); without parent_id it goes at the top level. Give a project to put a top-level page in it; a page inside another joins the parent's project. Link to another page with [Title](ariadne:page/<id>). Inside a database the page is a row, and its Markdown may start with front matter setting its properties, as read_page shows it. Returns the new id and where the page now is: check that before telling the user where it went.",
      inputSchema: {
        title: z.string().max(500),
        parent_id: ParentRef.optional(),
        markdown: z.string().max(MAX_MARKDOWN).optional(),
        project: ProjectRef.optional(),
      },
    },
    guard(({ title, parent_id, markdown, project: ref }: CreateArgs) => {
      const project = scope(ref);
      let parent: Page | undefined;
      if (parent_id !== undefined) {
        const found = findPage(pages.list(), parent_id, (id) =>
          pages.databases.is(id),
        );
        if ('error' in found) return failure(found.error);
        parent = found.page;
        if (project && parent.projectId !== project.id) {
          return failure(
            `That parent page is not in ${projectName(project)}. Leave out the project, or pick a parent inside it.`,
          );
        }
      }
      const id =
        createRow(databases && { pages, databases }, {
          parentId: parent?.id,
          title,
          content: () => rowContent(markdown, undefined, toBlocks),
        }) ??
        createPage(
          { pages, toBlocks, change },
          {
            parentId: parent?.id ?? null,
            title,
            markdown,
            projectId: project?.id ?? null,
          },
        );
      return text(
        `Created “${title || 'Untitled'}” (id: ${id}), ${placeOf(pages, id, projectById)}.`,
      );
    }),
  );
}

/** An ordinary page with its Markdown, converted first so bad Markdown leaves no page behind. */
function createPage(
  {
    pages,
    toBlocks,
    change,
  }: {
    pages: PageStore;
    toBlocks: (markdown: string) => Y.XmlElement[];
    change: (id: string, edit: (doc: Y.Doc) => void) => void;
  },
  {
    parentId,
    title,
    markdown,
    projectId,
  }: {
    parentId: string | null;
    title: string;
    markdown: string | undefined;
    projectId: string | null;
  },
): string {
  const blocks = markdown ? toBlocks(markdown) : [];
  const page = pages.create(parentId, title, AGENT_ORIGIN, projectId);
  if (blocks.length > 0) {
    change(page.id, (doc) => doc.getXmlFragment('content').insert(0, blocks));
  }
  return page.id;
}
