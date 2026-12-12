import { PageId, type Page, type Project } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { failure, text, type ToolResult } from './mcp-answer.ts';
import { ProjectRef, projectName } from './mcp-projects.ts';
import type { PageStore } from './pages.ts';

/** Most lines one answer lists; a bigger workspace is read a part at a time. */
export const MAX_TREE_LINES = 500;

interface TreeArgs {
  project?: string | undefined;
  parent_id?: string | undefined;
  depth?: number | undefined;
}

/**
 * How many pages each page holds, at any depth. Counted from the leaves up
 * without recursion, so a chain thousands of pages deep is fine.
 */
function subtreeSizes(
  all: readonly Page[],
  children: ReadonlyMap<string | null, readonly Page[]>,
): Map<string, number> {
  const ids = new Set(all.map((page) => page.id));
  // Parents before their pages, starting from pages whose parent isn't listed.
  const order = all.filter(
    (page) => page.parentId === null || !ids.has(page.parentId),
  );
  for (let i = 0; i < order.length; i += 1)
    order.push(...(children.get(order[i]!.id) ?? []));
  const sizes = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const page = order[i]!;
    const own = sizes.get(page.id) ?? 0;
    if (page.parentId !== null)
      sizes.set(page.parentId, (sizes.get(page.parentId) ?? 0) + 1 + own);
  }
  return sizes;
}

/** The page tree as indented lines, at most `MAX_TREE_LINES` of them. */
function treeLines(
  all: readonly Page[],
  {
    root,
    project,
    depth,
  }: {
    root: string | null;
    project: Project | undefined;
    depth: number;
  },
): { lines: string[]; left: number } {
  const children = new Map<string | null, Page[]>();
  for (const page of all) {
    const siblings = children.get(page.parentId);
    if (siblings) siblings.push(page);
    else children.set(page.parentId, [page]);
  }
  for (const siblings of children.values())
    siblings.sort((a, b) => a.position - b.position);
  const sizes = subtreeSizes(all, children);
  const inside = (id: string) => sizes.get(id) ?? 0;

  const lines: string[] = [];
  let left = 0;
  const walk = (parent: string | null, level: number) => {
    for (const page of children.get(parent) ?? []) {
      // Pages inside another always share its project.
      if (parent === null && project && page.projectId !== project.id) continue;
      if (lines.length >= MAX_TREE_LINES) {
        left += 1 + inside(page.id);
        continue;
      }
      const hidden = level + 1 >= depth ? inside(page.id) : 0;
      lines.push(
        `${'  '.repeat(level)}- ${page.title || 'Untitled'} (id: ${page.id}${page.isTemplate ? ', template' : ''}${page.icon ? ', icon: ' + page.icon : ''}${
          hidden > 0 ? `, ${hidden} more inside` : ''
        })`,
      );
      if (hidden === 0) walk(page.id, level + 1);
    }
  };
  walk(root, 0);
  return { lines, left };
}

/** What `list_pages` says, with a line for the pages left out. */
function answer({
  lines,
  left,
  parent,
  project,
}: {
  lines: string[];
  left: number;
  parent: Page | undefined;
  project: Project | undefined;
}): string {
  const more =
    left === 0
      ? ''
      : `\n…and ${left} more ${left === 1 ? 'page' : 'pages'}. List the pages inside one with parent_id, keep to a project with project, or find one with search_pages.`;
  const listed = `${lines.join('\n')}${more}`;
  if (parent) {
    const title = parent.title || 'Untitled';
    return lines.length === 0
      ? `“${title}” has no pages inside it.`
      : `Pages inside “${title}”:\n${listed}`;
  }
  if (!project)
    return lines.length === 0 ? 'The workspace has no pages yet.' : listed;
  return lines.length === 0
    ? `${projectName(project)} has no pages yet.`
    : `Pages in ${projectName(project)}:\n${listed}`;
}

/** `list_pages`: the page tree, or a part of it, in one pass over the pages. */
export function registerPageTreeTool(
  server: McpServer,
  {
    pages,
    scope,
    guard,
  }: {
    pages: PageStore;
    scope: (ref: string | undefined) => Project | undefined;
    guard: <A>(run: (args: A) => ToolResult) => (args: A) => ToolResult;
  },
): void {
  server.registerTool(
    'list_pages',
    {
      title: 'List pages',
      description: `List the pages in the Ariadne workspace as an indented tree, with each page id. Give a project to list only its pages, parent_id to list only the pages inside one page, and depth to list fewer levels (a page whose pages are left out says how many it holds). At most ${MAX_TREE_LINES} pages are listed at once; search_pages finds a page by its words.`,
      inputSchema: {
        project: ProjectRef.optional(),
        parent_id: PageId.optional(),
        depth: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(({ project: ref, parent_id, depth = 50 }: TreeArgs) => {
      const project = scope(ref);
      const all = pages.list();
      const parent =
        parent_id === undefined
          ? undefined
          : all.find((page) => page.id === parent_id);
      if (parent_id !== undefined && !parent)
        return failure(
          'No page has that id (it may be in the trash). list_pages shows them.',
        );
      if (project && parent && parent.projectId !== project.id)
        return failure(
          `That page is not in ${projectName(project)}. Leave out the project, or pick a page inside it.`,
        );
      const { lines, left } = treeLines(all, {
        root: parent_id ?? null,
        project,
        depth,
      });
      return text(answer({ lines, left, parent, project }));
    }),
  );
}
