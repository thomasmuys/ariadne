import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { OWN_CONNECTIONS, type Identity } from '@ariadne/contracts';
import { tmpdir } from 'node:os';
import type { ConnectionFinder } from '../ai/sign-in-folder.ts';
import type { AiService } from '../ai/ai.ts';
import type { BrowserSites } from '../browser/history-rpc.ts';
import type { ArtifactStore } from '../artifacts/store.ts';
import type { CommentStore } from '../comments.ts';
import type { FileStore } from '../files/store.ts';
import {
  claudeEnv,
  defaultQuery,
  type RunQuery,
} from '../claude-code/claude-code.ts';
import { findClaude } from '../claude-code/claude-program.ts';
import { codexAccess, type CodexAccess } from '../codex/codex.ts';
import { acpAccess, type AcpAccess, type AcpStart } from '../acp/acp-access.ts';
import {
  ANTIGRAVITY_CLI,
  COPILOT_CLI,
  GEMINI_CLI,
  type AcpHarnessId,
} from '../acp/acp-agents.ts';
import type { WorkspaceDb } from '../db/index.ts';
import type { ToolHook } from '../mcp-hook.ts';
import type { Memory } from '../memory.ts';
import type { ProjectInstructionsStore } from '../project-context/instructions.ts';
import {
  personalMemoryOnly,
  type ChatMemory,
} from '../project-context/memory.ts';
import type { RepositoryInstructionsStore } from '../project-context/repositories.ts';
import type { Databases } from '../databases/databases.ts';
import type { PageStore } from '../pages.ts';
import type { MailAgent } from '../mail/agent.ts';
import type { Runs } from '../runs/tracker.ts';
import type { TaskStore } from '../tasks/store.ts';
import type { SharedFileUndoer } from './shared-file-changes.ts';
import type { UndoStores } from './undo.ts';
import type { UsageStore } from '../usage/store.ts';

/** Who a reply works as: its connections, and its id when it is a stored identity. */
type ReplyIdentity = Pick<Identity, 'connections'> &
  Partial<Pick<Identity, 'id'>>;

/** A project's instructions as chats get them. */
type ChatInstructions = Pick<ProjectInstructionsStore, 'forChat'>;

/** Both Memory pages as chats get them, and a project's to add to. */

/** A project's repositories' own instruction files as chats get them. */
type ChatRepositories = Pick<RepositoryInstructionsStore, 'forChat'>;

/** What `Conversations` is made with; tests pass stand-ins. */
export interface ConversationOptions {
  db: WorkspaceDb;
  /** Names what a reply read, and records and undoes what it changed. */
  pages: PageStore;
  /** Databases' rows and properties, whose changes the chat records and undoes. */
  databases?: Databases | undefined;
  tasks: TaskStore;
  artifacts: ArtifactStore;
  comments: CommentStore;
  /** Where attached files are stored; none refuses them. */
  files?: Pick<FileStore, 'info' | 'read'> | undefined;
  /** Sent with every question; saves the facts replies suggest. */
  memory: Memory;
  /**
   * Both Memory pages a reply gets (the project's, and the user's own
   * unless the project turned it off), and where facts saved to a project
   * go. Left out, replies get the user's own page only.
   */
  projectMemory?: ChatMemory | undefined;
  /** Each project's instructions, sent with every question asked in it. */
  instructions?: ChatInstructions | undefined;
  /** The project's followed repositories' files, read for every question. */
  repositories?: ChatRepositories | undefined;
  /** Mail, whose changes the chat records and undoes. */
  mail?: MailAgent | undefined;
  browserSites?: BrowserSites | undefined;
  /** Projects' shared files, whose changes the chat records and undoes. */
  sharedFiles?: SharedFileUndoer | undefined;
  /** The workspace tools agents get, made fresh for each reply. */
  tools: (around: ToolHook) => McpServer;
  /** Answers with a local model. */
  ai: Pick<AiService, 'reply'>;
  query?: RunQuery;
  /** Claude Code to start, instead of looking for one. */
  claudePath?: string | undefined;
  findClaudePath?: () => Promise<string | undefined>;
  env?: Record<string, string | undefined>;
  /** The user's Codex, for replies on their ChatGPT plan. */
  codex?: CodexAccess;
  /** How the ACP agents start: stand-ins in tests. */
  acp?: AcpStart;
  /** The connections the user added, each with its own sign-in folder. */
  connections?: ConnectionFinder;
  /**
   * Who Ariadne works as in a project (null: outside one), whose
   * connections replies sign in with.
   */
  identityOf?: (projectId: string | null) => ReplyIdentity;
  /** Where the tokens replies spend are kept. */
  usage?: UsageStore | undefined;
  cwd?: string;
  /** Counts replies as agent work, so an update waits for them. */
  tracker?: Runs | undefined;
  now?: () => Date;
}

/** What `Conversations` works with, its defaults filled in. */
export type ConversationDeps = UndoStores & {
  files: Pick<FileStore, 'info' | 'read'> | undefined;
  memory: Memory;
  projectMemory: ChatMemory;
  instructions: ChatInstructions;
  repositories: ChatRepositories;
  tools: (around: ToolHook) => McpServer;
  ai: Pick<AiService, 'reply'>;
  query: RunQuery;
  claudePath: () => Promise<string | undefined>;
  env: Record<string, string | undefined>;
  codex: CodexAccess;
  acp: Record<AcpHarnessId, AcpAccess>;
  connections: ConnectionFinder;
  identityOf: (projectId: string | null) => ReplyIdentity;
  usage: UsageStore | undefined;
  cwd: string;
  tracker: Runs | undefined;
  now: () => Date;
};

/** The options with their defaults: the user's own tools, found as needed. */
export function conversationDeps(
  options: ConversationOptions,
): ConversationDeps {
  const {
    db,
    pages,
    databases,
    tasks,
    artifacts,
    comments,
    files,
    memory,
    instructions = { forChat: () => undefined },
    repositories = { forChat: () => Promise.resolve(undefined) },
    mail,
    browserSites,
    sharedFiles,
    tools,
    ai,
    query = defaultQuery,
    claudePath = process.env['ARIADNE_CLAUDE_PATH'] || undefined,
    findClaudePath = findClaude,
    env = claudeEnv(process.env),
    codex = codexAccess(),
    acp = {},
    connections = { find: () => undefined },
    identityOf = () => ({ connections: OWN_CONNECTIONS }),
    usage,
    cwd = tmpdir(),
    tracker,
    now = () => new Date(),
  } = options;
  return {
    db,
    pages,
    databases,
    tasks,
    artifacts,
    comments,
    files,
    memory,
    projectMemory: chatMemory(options),
    instructions,
    repositories,
    mail,
    browserSites,
    sharedFiles,
    tools,
    ai,
    query,
    // Looked for at each reply, so installing Claude Code needs no restart.
    claudePath: claudePath ? () => Promise.resolve(claudePath) : findClaudePath,
    env,
    codex,
    acp: {
      gemini: acpAccess(GEMINI_CLI, acp),
      antigravity: acpAccess(ANTIGRAVITY_CLI, acp),
      copilot: acpAccess(COPILOT_CLI, acp),
    },
    connections,
    identityOf,
    usage,
    cwd,
    tracker,
    now,
  };
}

/** Both Memory pages for replies: the project's when given, else the user's own only. */
const chatMemory = ({
  projectMemory,
  memory,
  pages,
}: ConversationOptions): ChatMemory =>
  projectMemory ?? personalMemoryOnly(memory, pages);
