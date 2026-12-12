import {
  daySpan,
  MATCH_END,
  MATCH_START,
  PageId,
  type TaskActor,
} from '@ariadne/contracts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as Y from 'yjs';
import { z } from 'zod';
import type { Settings } from './settings/store.ts';
import { registerSettingsTools } from './settings/mcp.ts';
import type { AgentKeys } from './agent-keys.ts';
import { ActorOrigin, AGENT_ORIGIN } from './origins.ts';
import { fromMarkdown, MarkdownError } from './markdown/parse.ts';
import { registerArtifactTools } from './artifacts/mcp.ts';
import type { Backlinks } from './backlinks/backlinks.ts';
import { registerBacklinkTools } from './backlinks/mcp.ts';
import type { ArtifactStore } from './artifacts/store.ts';
import type { FileLookup } from './files/markdown.ts';
import type { BrowserTabs } from './browser/bridge.ts';
import { registerCalendarTools, type CalendarTools } from './calendars/mcp.ts';
import { registerDiagnosticsTools } from './diagnostics/mcp.ts';
import type { DiagnosticsLog } from './diagnostics/log.ts';
import { registerBrowserTools } from './browser/mcp.ts';
import { registerCommentTools } from './mcp-comments.ts';
import { hookTools, type ToolHook } from './mcp-hook.ts';
import {
  findProject,
  ProjectRef,
  projectName,
  registerProjectTools,
  type SharedFolderPaths,
} from './mcp-projects.ts';
import { failure, text } from './mcp-answer.ts';
import { registerPageTreeTool } from './mcp-page-tree.ts';
import { MAX_MARKDOWN, registerPageActions } from './mcp-page-create.ts';
import { registerTrashTools } from './mcp-trash.ts';
import {
  registerSharedFileTools,
  type SharedFileTools,
} from './shared-files/mcp.ts';
import { registerActivityTools } from './project-activity/mcp.ts';
import type { ProjectActivity } from './project-activity/store.ts';
import {
  registerProjectFileTools,
  type ProjectTextSearch,
} from './project-files/mcp.ts';
import { registerTaskTools } from './tasks/mcp.ts';
import type { MailAgent } from './mail/agent.ts';
import { registerMailTools } from './mail/mcp.ts';
import { registerNeedsYouTool } from './needs-you/mcp.ts';
import type { NeedsYou } from './needs-you/needs-you.ts';
import { storedMarkdown } from './stored-markdown.ts';
import { labelNames } from './tasks/label-names.ts';
import { EditError, editPage, replaceText } from './page-edit.ts';
import type { CommentStore } from './comments.ts';
import type { PageStore } from './pages.ts';
import type { ProjectStore } from './projects.ts';
import type { MeaningSearch } from './semantic.ts';
import { registerMeaningTool } from './mcp-meaning.ts';
import type { Databases } from './databases/databases.ts';
import { registerDatabaseTools } from './databases/mcp.ts';
import { readFrontMatter, writeFrontMatter } from './databases/front-matter.ts';
import type { Runs } from './runs/tracker.ts';
import { registerRunTools, type RunFinder } from './runs/mcp.ts';
import {
  registerRememberTool,
  type AgentMemory,
} from './project-context/mcp.ts';
import {
  registerConversationTools,
  type ConversationFinder,
  type ConversationMover,
} from './conversations/mcp.ts';
import type { TaskStore } from './tasks/store.ts';
import { startMcpHttp, type RunningMcp } from './mcp-http.ts';
import { DaySpanInput } from './search-scope.ts';
import { registerUsageTools, type UsageReader } from './usage/mcp.ts';

export type { RunningMcp } from './mcp-http.ts';

/** Port the MCP server listens on by default, next to the host's own. */
export const DEFAULT_MCP_PORT = 47701;

/** An item's current title by its id, or undefined once it is gone. */
type TitleLookup = (id: string) => string | undefined;

export interface McpOptions {
  settings?: Settings | undefined;
  pages: PageStore;
  tasks: TaskStore;
  /** Databases' rows and properties; agents get database tools when given. */
  databases?: Databases | undefined;
  /** Comment threads; agents get comment tools when given. */
  comments?: CommentStore;
  /** Projects; agents get project tools and can scope to one when given. */
  projects?: ProjectStore;
  /** What happened in each project; agents get a tool to read it when given. */
  activity?: ProjectActivity;
  /** Search by meaning, when the host has a model. */
  semantic?: MeaningSearch | undefined;
  /** Why a page is the user's alone to change (`WorkspaceTools.userOnly`). */
  userOnly?: ((id: string) => string | undefined) | undefined;
  /** The token, or a function that reads it once the port is bound. */
  token: string | (() => string);
  port?: number;
  /** Counts agents' calls as work in progress, so updates wait for them. */
  runs?: Runs;
  /** Runs' own keys, so their agents' tabs use their identity's profile. */
  keys?: AgentKeys;
  /** The app's web tabs; agents get browser tools when given. */
  browser?: BrowserTabs;
  /** Artifacts; agents get tools to make and embed them when given. */
  artifacts?: ArtifactStore;
  /** A mail message's subject by its Message-ID, for links to it in pages. */
  mailSubject?: TitleLookup;
  /** The mail inbox; agents get tools to read it and write drafts when given. */
  mail?: MailAgent;
  /** Stored files, so agents can place one in a page by its link. */
  files?: FileLookup;
  /** The diagnostics log; agents get a tool to read it when given. */
  diagnostics?: DiagnosticsLog;
  /** Search inside projects' linked folders; agents get a tool for it when given. */
  projectFiles?: ProjectTextSearch;
  /** Search over agent runs; agents get a tool to find runs when given. */
  runSearch?: RunFinder;
  /** What waits on the user. Only the user can answer. */
  needsYou?: NeedsYou['waiting'];
  /** Search over conversations; agents get a tool to find them when given. */
  conversationSearch?: ConversationFinder;
  /** Moves conversations between projects; agents get a tool for it when given. */
  conversationMoves?: ConversationMover;
  /** The user's agenda and meeting notification setting. */
  calendars?: CalendarTools;
  /** Backlinks' passages and unlinked mentions; agents get tools for them when given. */
  backlinks?: Backlinks;
  /** AI usage and plan limits, as the Usage view shows them; agents get tools when given. */
  usage?: UsageReader;
  /** Projects' memory; agents get `remember` when given. */
  memory?: AgentMemory;
  /** Projects' shared folders, which the project tools name when given. */
  sharedFolders?: SharedFolderPaths;
  /** A project's shared files, to list, read and add to. */
  sharedFiles?: SharedFileTools;
}

/**
 * Serves the workspace to agents (Claude Code, Codex, any MCP client) over
 * streamable HTTP on localhost. Every request carries the token as a bearer
 * header. Browsers are refused: they send an Origin header, agents do not.
 */
export function startMcp({
  token,
  port = DEFAULT_MCP_PORT,
  runs,
  keys,
  ...tools
}: McpOptions): Promise<RunningMcp> {
  return startMcpHttp({
    port,
    token,
    // An agent is at work from its first call until a while after its last.
    ...(runs ? { begin: () => runs.begin() } : {}),
    ...(keys ? { keys } : {}),
    server: (caller) =>
      workspaceServer({
        ...tools,
        ...(caller?.browserProfile === undefined
          ? {}
          : { browserProfile: caller.browserProfile }),
        ...(caller ? { actor: caller.actor } : {}),
      }),
  });
}

// ── Tools ──────────────────────────────────────────────────────────────────

export interface WorkspaceTools {
  settings?: Settings | undefined;
  pages: PageStore;
  tasks: TaskStore;
  /** Databases' rows and properties, for database tools and rows' front matter. */
  databases?: Databases | undefined;
  semantic?: MeaningSearch | undefined;
  comments?: CommentStore | undefined;
  projects?: ProjectStore | undefined;
  /** Sees every call, such as to record what it changed. */
  around?: ToolHook | undefined;
  /** A conversation's current title, for links to it in pages. */
  conversationTitle?: TitleLookup | undefined;
  /** A mail message's subject by its Message-ID, for links to it in pages. */
  mailSubject?: TitleLookup | undefined;
  /** The mail inbox, for agents and the chat. Nothing it offers sends. */
  mail?: MailAgent | undefined;
  /** The app's web tabs. Only agents get them: the chat has no use for them yet. */
  browser?: BrowserTabs | undefined;
  /** The profile the caller's tabs open in, from its run's identity. */
  browserProfile?: string | undefined;
  /** Artifacts, which agents and the chat make and embed in pages. */
  artifacts?: ArtifactStore | undefined;
  /** Stored files, so a link to one alone in its paragraph places it. */
  files?: FileLookup | undefined;
  /** The diagnostics log. Only agents get it, like the browser. */
  diagnostics?: DiagnosticsLog | undefined;
  /** Search inside projects' linked folders, for agents and the chat. */
  projectFiles?: ProjectTextSearch | undefined;
  /** What happened in each project, for agents and the chat. */
  activity?: ProjectActivity | undefined;
  /** Search over agent runs. Only agents get it for now. */
  runSearch?: RunFinder | undefined;
  needsYou?: NeedsYou['waiting'] | undefined;
  /** Search over conversations with the assistant, for agents and the chat. */
  conversationSearch?: ConversationFinder | undefined;
  /** Moves conversations between projects, for agents and the chat. */
  conversationMoves?: ConversationMover | undefined;
  /** The user's agenda, also read by Upcoming, and meeting notifications. */
  calendars?: CalendarTools | undefined;
  /** Backlinks' passages and unlinked mentions, for agents and the chat. */
  backlinks?: Backlinks | undefined;
  /** AI usage and plan limits, for agents and the chat. */
  usage?: UsageReader | undefined;
  /** Projects' memory, for `remember`. Only agents get it: chats suggest. */
  memory?: AgentMemory | undefined;
  /** Projects' shared folders, which the project tools name. */
  sharedFolders?: SharedFolderPaths | undefined;
  /** A project's shared files, to list, read and add to. */
  sharedFiles?: SharedFileTools | undefined;
  /** Who calls: task activity names them. An agent of the user's own by default. */
  actor?: TaskActor | undefined;
  /**
   * Why page `id` is the user's alone to change (a project's Instructions
   * page), or undefined when agents may change it.
   */
  userOnly?: ((id: string) => string | undefined) | undefined;
}

/** The tools an agent gets. Writes go through the stores like the app's own. */
export function workspaceServer({
  settings,
  pages,
  tasks,
  databases,
  semantic,
  comments,
  projects,
  activity,
  around,
  conversationTitle,
  mailSubject,
  mail,
  browser,
  browserProfile,
  artifacts,
  files,
  diagnostics,
  projectFiles,
  calendars,
  backlinks,
  usage,
  memory,
  sharedFolders,
  sharedFiles,
  actor = { kind: 'agent', name: null, runId: null },
  userOnly = () => undefined,
  ...work
}: WorkspaceTools): McpServer {
  const server = new McpServer({ name: 'ariadne', version: '0.1.0' });
  if (around) hookTools(server, around);

  /** The project an agent named, or undefined for the whole workspace. */
  const scope = (ref: string | undefined) =>
    ref === undefined ? undefined : findProject(projects, ref);

  const titleOf = (id: string) =>
    pages.list().find((page) => page.id === id)?.title;

  /** Runs a change on a page's document and stores it as one update. */
  // Marked as an agent's change: open editors can undo it.
  const change = (id: string, edit: (doc: Y.Doc) => void) => {
    refuseUserOnly(id);
    editPage(pages, id, edit, AGENT_ORIGIN);
  };

  /** Refuses a change to a page only the user changes. */
  const refuseUserOnly = (id: string) => {
    const why = userOnly(id);
    if (why !== undefined) throw new EditError(why);
  };

  const toBlocks = (markdown: string) =>
    fromMarkdown(markdown, { labels: labelNames(tasks), files });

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

  registerPageTreeTool(server, { pages, scope, guard });

  server.registerTool(
    'search_pages',
    {
      title: 'Search pages',
      description:
        'Find pages by words in their title or text. Pages with every word (or the start of one) come first, then pages with the words inside longer words or with one typo. Returns ids, titles and a snippet with matches in **bold**. Give a project to search only its pages, and after or before to keep to pages last changed in those days.',
      inputSchema: {
        query: z.string().trim().min(1).max(200),
        limit: z.number().int().min(1).max(50).optional(),
        project: ProjectRef.optional(),
        ...DaySpanInput,
      },
      annotations: { readOnlyHint: true },
    },
    guard(
      ({
        query,
        limit,
        project,
        after,
        before,
      }: {
        query: string;
        limit?: number | undefined;
        project?: string | undefined;
        after?: string | undefined;
        before?: string | undefined;
      }) => {
        const scoped = scope(project);
        const hits = pages.search(query, {
          limit: limit ?? 10,
          projectId: scoped?.id,
          ...daySpan({ after, before }),
        });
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

  if (semantic) registerMeaningTool(server, { semantic, pages, tasks, scope });

  server.registerTool(
    'read_page',
    {
      title: 'Read page',
      description:
        'Read a page as Markdown, with its title as a heading. Links to other pages read as [Title](ariadne:page/<id>), links to chat conversations as [Title](ariadne:conversation/<id>), links to mail messages as [Subject](ariadne:mail/<Message-ID>) and task chips as [T-12 Title](ariadne:task/<id>). Tables are GitHub tables, equations are TeX between $$ lines (a block) or $…$ (inside a line), diagrams are ```mermaid code blocks, callouts are GitHub alerts (> [!WARNING]), toggles are <details> with a <summary>, and blocks side by side read in order between <!-- columns -->, <!-- column --> before each column (<!-- column 40% --> once the user set its width) and <!-- /columns -->. A live task list reads as [Task list](ariadne:tasks?<filter>), with its label by name (label=Bug). A file in the page (a PDF, audio, video or any other file) reads as [name](ariadne-file://files/<id>) alone in its paragraph. A database row starts with its properties as front matter: Name: value lines between --- lines.',
      inputSchema: { id: PageId },
      annotations: { readOnlyHint: true },
    },
    guard(({ id }: { id: string }) => {
      const markdown = storedMarkdown(pages.load(id), {
        pages,
        tasks,
        conversationTitle,
        mailSubject,
      });
      const row = databases?.rows.row(id);
      const front = row ? writeFrontMatter(row) : '';
      const title = pages.list().find((page) => page.id === id)?.title;
      const open =
        comments?.list(id).filter((thread) => !thread.resolvedAt).length ?? 0;
      const note =
        open > 0
          ? `\n\n---\n${open === 1 ? 'One open comment thread is' : `${open} open comment threads are`} on this page; read them with list_comments.`
          : '';
      return text(`${front}# ${title || 'Untitled'}\n\n${markdown}${note}`);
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

  registerPageActions(server, {
    tasks,
    refuseUserOnly,
    pages,
    databases,
    scope,
    projectById: (id) => projects?.list().find((project) => project.id === id),
    guard,
    toBlocks,
    change,
  });

  server.registerTool(
    'append_to_page',
    {
      title: 'Append to page',
      description:
        'Add Markdown to the end of a page: headings, paragraphs, lists, quotes, code blocks, tables, equations in TeX (a block between lines holding only $$, or $x^2$ inside a line; a literal dollar in text is \\$), Mermaid diagrams (a ```mermaid code block), callouts (> [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION]), toggles (<details> on its own line, then <summary>Title</summary>, the folded blocks, and </details> on its own line), 2 to 5 columns side by side (<!-- columns --> on its own line, then <!-- column --> or <!-- column 40% --> before the blocks of each column, and <!-- /columns -->; columns do not nest), bold, italic and links. Link to another page with [Title](ariadne:page/<id>). Embed an artifact with [Title](ariadne:artifact/<id>) alone in its paragraph. Show a live list of tasks with [Task list](ariadne:tasks?status=open&epic=<id>) alone in its paragraph (filters: project, status open|todo|doing|done, label (its name, URL-encoded), epic, layout=board). Show a live web page with [Site name](ariadne:web?height=480&url=<URL-encoded address>) alone in its paragraph (height 160 to 1600 pixels). Show a database live with [Database title](ariadne:database?id=<database page id>&view=<view id>) alone in its paragraph (view is optional; leave it out for the first view; get_database lists the views). Place a file the workspace already stores with the [name](ariadne-file://files/<id>) link read_page shows for it, alone in its paragraph. On a database row, front matter at the start (Name: value lines between --- lines, as read_page shows them) sets those properties; it may come alone.',
      inputSchema: {
        id: PageId,
        markdown: z.string().min(1).max(MAX_MARKDOWN),
      },
    },
    guard(({ id, markdown }: { id: string; markdown: string }) => {
      // A row's front matter sets its properties (#935).
      const front = databases?.rows.row(id) && readFrontMatter(markdown);
      const body = front ? front.body : markdown;
      const blocks = body.trim() ? toBlocks(body) : [];
      if (front && databases) {
        databases.rows.setInput(
          [{ rowId: id, values: Object.fromEntries(front.fields) }],
          { origin: AGENT_ORIGIN, ariadneOwn: 'skip' },
        );
        if (blocks.length === 0) return text(`Set the properties.`);
      }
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

  if (databases) {
    registerDatabaseTools(
      server,
      { pages, databases, blocks: toBlocks, guard },
      scope,
    );
  }
  registerTrashTools(server, pages);
  registerTaskTools(server, {
    tasks,
    pages,
    scope,
    files,
    origin: new ActorOrigin(actor),
    calendars: calendars?.store,
    projects: projects && (() => projects.list()),
  });
  registerCalendarTools(server, calendars);
  if (comments) registerCommentTools(server, comments, pages);
  if (projects)
    registerProjectTools(server, { projects, pages, tasks, sharedFolders });
  if (activity) registerActivityTools(server, activity, projects);
  registerFolderTools(server, { projects, projectFiles, sharedFiles });
  if (browser) registerBrowserTools(server, browser, browserProfile);
  if (artifacts) registerArtifactTools(server, artifacts);
  if (backlinks) registerBacklinkTools(server, backlinks);
  registerAboutAriadne(server, { diagnostics, usage, projects, settings });
  if (mail) registerMailTools(server, mail, actor);
  registerRememberTool(server, { memory, actor, guard });
  registerWorkTools(server, { ...work, projects });
  return server;
}

/** Tools for projects' linked folders and shared folders, when given. */
function registerFolderTools(
  server: McpServer,
  {
    projects,
    projectFiles,
    sharedFiles,
  }: Pick<WorkspaceTools, 'projects' | 'projectFiles' | 'sharedFiles'>,
): void {
  if (projectFiles) registerProjectFileTools(server, projects, projectFiles);
  if (sharedFiles) registerSharedFileTools(server, sharedFiles, projects);
}

/** Tools for agent runs, what waits on the user and conversations. */
function registerWorkTools(
  server: McpServer,
  {
    needsYou,
    runSearch,
    conversationSearch,
    conversationMoves,
    projects,
  }: Pick<
    WorkspaceTools,
    | 'needsYou'
    | 'runSearch'
    | 'conversationSearch'
    | 'conversationMoves'
    | 'projects'
  >,
): void {
  if (needsYou) registerNeedsYouTool(server, needsYou, projects);
  if (runSearch) registerRunTools(server, runSearch, projects);
  if (conversationSearch)
    registerConversationTools(server, {
      search: conversationSearch,
      moves: conversationMoves,
      projects,
    });
}

/** Tools about Ariadne itself: its diagnostics log and AI usage, when given. */
function registerAboutAriadne(
  server: McpServer,
  {
    diagnostics,
    settings,
    usage,
    projects,
  }: Pick<WorkspaceTools, 'diagnostics' | 'settings' | 'usage' | 'projects'>,
): void {
  if (diagnostics) registerDiagnosticsTools(server, diagnostics);
  if (settings) registerSettingsTools(server, settings);
  if (usage) registerUsageTools(server, usage, projects);
}

function isBadRequest(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error as { code: unknown }).code === 'bad_request'
  );
}
