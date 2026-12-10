import { MATCH_END, MATCH_START, PageId } from '@ariadne/contracts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname } from 'node:path';
import * as Y from 'yjs';
import { z } from 'zod';
import { AGENT_ORIGIN } from './origins.ts';
import { fromMarkdown, MarkdownError, toMarkdown } from './markdown.ts';
import { registerCommentTools } from './mcp-comments.ts';
import {
  findProject,
  ProjectRef,
  projectName,
  registerProjectTools,
} from './mcp-projects.ts';
import { registerTaskTools } from './mcp-tasks.ts';
import { EditError, replaceText } from './page-edit.ts';
import type { CommentStore } from './comments.ts';
import type { PageStore } from './pages.ts';
import type { ProjectStore } from './projects.ts';
import {
  meaningHitsText,
  type MeaningFilter,
  type MeaningSearch,
} from './semantic.ts';
import type { Runs } from './runs.ts';
import type { TaskStore } from './tasks.ts';
import { tokensMatch } from './token.ts';

/** Port the MCP server listens on by default, next to the host's own. */
export const DEFAULT_MCP_PORT = 47701;

/** Largest request body an agent may send. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** Largest Markdown one call may write. */
const MAX_MARKDOWN = 200_000;

/**
 * The token agents use. Unlike the host's own token it survives restarts,
 * so an agent configured once keeps working. Stored next to the workspace,
 * readable only by the user.
 */
export function mcpToken(file: string): string {
  if (existsSync(file)) {
    const token = readFileSync(file, 'utf8').trim();
    if (/^[A-Za-z0-9_-]{32,}$/.test(token)) {
      // An older or copied file may be readable by others.
      chmodSync(file, 0o600);
      return token;
    }
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString('base64url');
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return token;
}

export interface McpOptions {
  pages: PageStore;
  tasks: TaskStore;
  /** Comment threads; agents get comment tools when given. */
  comments?: CommentStore;
  /** Projects; agents get project tools and can scope to one when given. */
  projects?: ProjectStore;
  /** Search by meaning, when the host has a model. */
  semantic?: MeaningSearch | undefined;
  /** The token, or a function that reads it once the port is bound. */
  token: string | (() => string);
  port?: number;
  /** Counts agents' calls as work in progress, so updates wait for them. */
  runs?: Runs;
}

export interface RunningMcp {
  url: string;
  close(): Promise<void>;
}

/**
 * Serves the workspace to agents (Claude Code, Codex, any MCP client) over
 * streamable HTTP on localhost. Every request carries the token as a bearer
 * header. Browsers are refused: they send an Origin header, agents do not.
 */
export async function startMcp({
  pages,
  tasks,
  comments,
  projects,
  semantic,
  token: tokenSource,
  port = DEFAULT_MCP_PORT,
  runs,
}: McpOptions): Promise<RunningMcp> {
  let token = '';
  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error('[mcp] request failed', error);
      if (!res.headersSent) reply(res, 500, 'Internal error');
      else res.end();
    });
  });

  let allowedHosts: Set<string> = new Set();
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== '/mcp') return reply(res, 404, 'Not found');
    // A web page could otherwise reach localhost, or rebind a name to it.
    if (req.headers.origin !== undefined) return reply(res, 403, 'Forbidden');
    if (!allowedHosts.has(req.headers.host ?? '')) {
      return reply(res, 403, 'Forbidden');
    }
    const auth = req.headers.authorization ?? '';
    const scheme = /^bearer\s+/i.exec(auth);
    const offered = scheme ? auth.slice(scheme[0].length).trim() : '';
    if (!token || !tokensMatch(offered, token)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      return reply(res, 401, 'Unauthorized');
    }
    // Stateless: every call stands alone, so there is nothing to stream back
    // or close.
    if (req.method !== 'POST') return reply(res, 405, 'Method not allowed');
    // An agent is at work from its first call until a while after its last.
    const end = runs?.begin();
    if (end) res.once('close', end);

    const body = await readJson(req);
    if (body === undefined) return reply(res, 400, 'Bad request');

    const mcp = workspaceServer(pages, tasks, semantic, comments, projects);
    // No session id generator: stateless mode.
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  };

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  try {
    token = typeof tokenSource === 'function' ? tokenSource() : tokenSource;
  } catch (error) {
    await closeServer(server);
    throw error;
  }
  const actual = (server.address() as AddressInfo).port;
  allowedHosts = new Set([`127.0.0.1:${actual}`, `localhost:${actual}`]);
  return {
    url: `http://127.0.0.1:${actual}/mcp`,
    close: () => closeServer(server),
  };
}

function reply(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'content-type': 'text/plain' }).end(message);
}

function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

// ── Tools ──────────────────────────────────────────────────────────────────

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});
const failure = (message: string) => ({ ...text(message), isError: true });

/** The tools an agent gets. Writes go through the stores like the app's own. */
export function workspaceServer(
  pages: PageStore,
  tasks: TaskStore,
  semantic?: MeaningSearch,
  comments?: CommentStore,
  projects?: ProjectStore,
): McpServer {
  const server = new McpServer({ name: 'ariadne', version: '0.1.0' });

  /** The project an agent named, or undefined for the whole workspace. */
  const scope = (ref: string | undefined) =>
    ref === undefined ? undefined : findProject(projects, ref);

  const titleOf = (id: string) =>
    pages.list().find((page) => page.id === id)?.title;

  /** Runs a change on a page's document and stores it as one update. */
  const change = (id: string, edit: (doc: Y.Doc) => void) => {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, pages.load(id));
      const before = Y.encodeStateVector(doc);
      edit(doc);
      // Marked as an agent's change: open editors can undo it.
      pages.applyUpdate(id, Y.encodeStateAsUpdate(doc, before), AGENT_ORIGIN);
    } finally {
      doc.destroy();
    }
  };

  /** Turns expected failures (a missing page, text not found) into answers. */
  const guard =
    <A>(run: (args: A) => ReturnType<typeof text>) =>
    (args: A) => {
      try {
        return run(args);
      } catch (error) {
        if (
          error instanceof EditError ||
          error instanceof MarkdownError ||
          isBadRequest(error)
        ) {
          return failure((error as Error).message);
        }
        throw error;
      }
    };

  server.registerTool(
    'list_pages',
    {
      title: 'List pages',
      description:
        'List every page in the Ariadne workspace as an indented tree, with each page id. Give a project to list only its pages.',
      inputSchema: { project: ProjectRef.optional() },
      annotations: { readOnlyHint: true },
    },
    guard(({ project: ref }: { project?: string | undefined }) => {
      const project = scope(ref);
      const all = pages.list();
      const lines: string[] = [];
      const walk = (parent: string | null, depth: number) => {
        for (const page of all
          .filter(
            (p) =>
              p.parentId === parent &&
              // Pages inside another always share its project.
              (parent !== null || !project || p.projectId === project.id),
          )
          .sort((a, b) => a.position - b.position)) {
          lines.push(
            `${'  '.repeat(depth)}- ${page.title || 'Untitled'} (id: ${page.id})`,
          );
          walk(page.id, depth + 1);
        }
      };
      walk(null, 0);
      if (!project) {
        return text(lines.join('\n') || 'The workspace has no pages yet.');
      }
      return text(
        lines.length === 0
          ? `${projectName(project)} has no pages yet.`
          : `Pages in ${projectName(project)}:\n${lines.join('\n')}`,
      );
    }),
  );

  server.registerTool(
    'search_pages',
    {
      title: 'Search pages',
      description:
        'Find pages by words in their title or text. Returns ids, titles and a snippet with matches in **bold**. Give a project to search only its pages.',
      inputSchema: {
        query: z.string().min(1).max(200),
        limit: z.number().int().min(1).max(50).optional(),
        project: ProjectRef.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(
      ({
        query,
        limit,
        project,
      }: {
        query: string;
        limit?: number | undefined;
        project?: string | undefined;
      }) => {
        const scoped = scope(project);
        const hits = pages.search(query, limit ?? 10, scoped?.id);
        if (hits.length === 0) {
          return text(
            `No pages${scoped ? ` in ${projectName(scoped)}` : ''} match “${query}”.`,
          );
        }
        return text(
          hits
            .map(
              (hit) =>
                `- ${hit.title || 'Untitled'} (id: ${hit.id})${
                  hit.snippet
                    ? `\n  ${hit.snippet.split(MATCH_START).join('**').split(MATCH_END).join('**')}`
                    : ''
                }`,
            )
            .join('\n'),
        );
      },
    ),
  );

  if (semantic) {
    server.registerTool(
      'search_by_meaning',
      {
        title: 'Search by meaning',
        description:
          'Find pages and tasks about a topic even when they use other words or another language, such as “enemy spawning” finding a page about wave generation. Returns ids, titles and the passage that matched best. Use search_pages for exact words. Give a project to search only its pages and tasks.',
        inputSchema: {
          query: z.string().min(1).max(500),
          limit: z.number().int().min(1).max(50).optional(),
          project: ProjectRef.optional(),
        },
        annotations: { readOnlyHint: true },
      },
      async ({ query, limit, project: ref }) => {
        let project;
        try {
          project = scope(ref);
        } catch (error) {
          if (isBadRequest(error)) return failure((error as Error).message);
          throw error;
        }
        let keep: MeaningFilter | undefined;
        if (project) {
          const inside = new Set([
            ...pages
              .list()
              .filter((page) => page.projectId === project.id)
              .map((page) => `page:${page.id}`),
            ...tasks
              .list()
              .filter((task) => task.projectId === project.id)
              .map((task) => `task:${task.id}`),
          ]);
          keep = (kind, id) => inside.has(`${kind}:${id}`);
        }
        const hits = await semantic.search(query, limit ?? 10, keep);
        if (hits.length === 0) {
          return text(
            `Nothing${project ? ` in ${projectName(project)}` : ''} close in meaning to “${query}”. The index may still be building.`,
          );
        }
        return text(meaningHitsText(hits));
      },
    );
  }

  server.registerTool(
    'read_page',
    {
      title: 'Read page',
      description:
        'Read a page as Markdown, with its title as a heading. Links to other pages read as [Title](ariadne:page/<id>) and task chips as [T-12 Title](ariadne:task/<id>). Tables are GitHub tables, callouts are GitHub alerts (> [!WARNING]) and toggles are <details> with a <summary>.',
      inputSchema: { id: PageId },
      annotations: { readOnlyHint: true },
    },
    guard(({ id }: { id: string }) => {
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, pages.load(id));
        const titles = new Map(
          pages.list().map((page) => [page.id, page.title]),
        );
        const byId = new Map(tasks.list().map((task) => [task.id, task]));
        const markdown = toMarkdown(
          doc,
          (target) => titles.get(target),
          (target) => byId.get(target),
        );
        const open =
          comments?.list(id).filter((thread) => !thread.resolvedAt).length ?? 0;
        const note =
          open > 0
            ? `\n\n---\n${open === 1 ? 'One open comment thread is' : `${open} open comment threads are`} on this page; read them with list_comments.`
            : '';
        return text(`# ${titles.get(id) || 'Untitled'}\n\n${markdown}${note}`);
      } finally {
        doc.destroy();
      }
    }),
  );

  server.registerTool(
    'page_links',
    {
      title: 'Page links',
      description:
        'List the pages a page links to and the pages that link to it (its backlinks), with titles and ids.',
      inputSchema: { id: PageId },
      annotations: { readOnlyHint: true },
    },
    guard(({ id }: { id: string }) => {
      const { links, backlinks } = pages.links(id);
      const list = (refs: { id: string; title: string }[]) =>
        refs.length === 0
          ? 'None.'
          : refs
              .map((ref) => `- ${ref.title || 'Untitled'} (id: ${ref.id})`)
              .join('\n');
      return text(
        `# ${titleOf(id) || 'Untitled'}\n\nLinks to:\n${list(links)}\n\nLinked from:\n${list(backlinks)}`,
      );
    }),
  );

  server.registerTool(
    'create_page',
    {
      title: 'Create page',
      description:
        "Create a page, at the top level or inside a parent page, optionally with Markdown content. Give a project to put a top-level page in it; a page inside another joins the parent's project. Link to another page with [Title](ariadne:page/<id>). Returns the new id.",
      inputSchema: {
        title: z.string().max(500),
        parent_id: PageId.optional(),
        markdown: z.string().max(MAX_MARKDOWN).optional(),
        project: ProjectRef.optional(),
      },
    },
    guard(
      ({
        title,
        parent_id,
        markdown,
        project: ref,
      }: {
        title: string;
        parent_id?: string | undefined;
        markdown?: string | undefined;
        project?: string | undefined;
      }) => {
        const project = scope(ref);
        if (project && parent_id !== undefined) {
          const parent = pages.list().find((page) => page.id === parent_id);
          if (parent && parent.projectId !== project.id) {
            return failure(
              `That parent page is not in ${projectName(project)}. Leave out the project, or pick a parent inside it.`,
            );
          }
        }
        // Convert first, so bad Markdown leaves no empty page behind.
        const blocks = markdown ? fromMarkdown(markdown) : [];
        const page = pages.create(
          parent_id ?? null,
          title,
          AGENT_ORIGIN,
          project?.id ?? null,
        );
        if (blocks.length > 0) {
          change(page.id, (doc) =>
            doc.getXmlFragment('content').insert(0, blocks),
          );
        }
        return text(
          `Created “${page.title || 'Untitled'}”${
            project ? ` in ${projectName(project)}` : ''
          } (id: ${page.id}).`,
        );
      },
    ),
  );

  server.registerTool(
    'append_to_page',
    {
      title: 'Append to page',
      description:
        'Add Markdown to the end of a page: headings, paragraphs, lists, quotes, code blocks, tables, callouts (> [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION]), toggles (<details> on its own line, then <summary>Title</summary>, the folded blocks, and </details> on its own line), bold, italic and links. Link to another page with [Title](ariadne:page/<id>).',
      inputSchema: {
        id: PageId,
        markdown: z.string().min(1).max(MAX_MARKDOWN),
      },
    },
    guard(({ id, markdown }: { id: string; markdown: string }) => {
      const blocks = fromMarkdown(markdown);
      if (blocks.length === 0) return failure('There is nothing to add.');
      change(id, (doc) => {
        const content = doc.getXmlFragment('content');
        content.insert(content.length, blocks);
      });
      return text(`Added ${blocks.length} block(s) to “${titleOf(id)}”.`);
    }),
  );

  server.registerTool(
    'replace_in_page',
    {
      title: 'Replace text in page',
      description:
        'Replace one exact piece of text on a page, keeping its formatting. `find` must appear exactly once, within one line. `replace` is plain text.',
      inputSchema: {
        id: PageId,
        find: z.string().min(1).max(20_000),
        replace: z.string().max(20_000),
      },
    },
    guard(
      ({
        id,
        find,
        replace,
      }: {
        id: string;
        find: string;
        replace: string;
      }) => {
        change(id, (doc) => replaceText(doc, find, replace));
        return text(`Replaced the text in “${titleOf(id)}”.`);
      },
    ),
  );

  server.registerTool(
    'rename_page',
    {
      title: 'Rename page',
      description: 'Change a page title.',
      inputSchema: { id: PageId, title: z.string().max(500) },
    },
    guard(({ id, title }: { id: string; title: string }) => {
      const page = pages.rename(id, title, AGENT_ORIGIN);
      return text(`Renamed to “${page.title}”.`);
    }),
  );

  server.registerTool(
    'delete_page',
    {
      title: 'Delete page',
      description:
        'Move a page and every page inside it to the trash. The user can restore them from the trash in the app for 30 days; after that they are deleted for good.',
      inputSchema: { id: PageId },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    guard(({ id }: { id: string }) => {
      const title = titleOf(id);
      const trashed = pages.delete(id, AGENT_ORIGIN);
      const inside = trashed.length - 1;
      return text(
        `Moved “${title || 'Untitled'}”${
          inside === 0
            ? ''
            : ` and ${inside === 1 ? 'one page' : `${inside} pages`} inside it`
        } to the trash.`,
      );
    }),
  );

  registerTaskTools(server, tasks, pages, scope);
  if (comments) registerCommentTools(server, comments, pages);
  if (projects) registerProjectTools(server, projects, pages, tasks);
  return server;
}

function isBadRequest(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error as { code: unknown }).code === 'bad_request'
  );
}
