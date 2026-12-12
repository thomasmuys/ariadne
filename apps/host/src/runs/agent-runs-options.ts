import type { AcpStart } from '../acp/acp-access.ts';
import type { AgentKeys } from '../agent-keys.ts';
import type { ConnectionFinder } from '../ai/sign-in-folder.ts';
import type { AskClaudeModels } from '../claude-code/claude-models.ts';
import type { RunQuery } from '../claude-code/claude-code.ts';
import type { RunStatus as AuthStatusRun } from '../claude-code/claude-sign-in.ts';
import type { CodexAccess } from '../codex/codex.ts';
import type { WorkspaceDb } from '../db/index.ts';
import type { IdentityStore } from '../identities/store.ts';
import type { SharedFolders } from '../project-context/shared-folder.ts';
import type { ProjectStore } from '../projects.ts';
import type { TaskStore } from '../tasks/store.ts';
import type { UsageStore } from '../usage/store.ts';
import type { OpenTerminal } from './harness/terminal.ts';
import type { InstructionsOf, MemoriesOf } from './session/session-text.ts';
import type { Runs } from './tracker.ts';

/** Stand-ins for how cloud runs start Claude Code, in tests. */
interface CloudStandIns {
  terminal?: OpenTerminal;
  authStatus?: AuthStatusRun;
  /** How long Claude Code may go on once it showed the link. */
  afterLinkMs?: number;
}

/** What `AgentRuns` is made with; tests pass stand-ins. */
export interface AgentRunsOptions {
  db: WorkspaceDb;
  projects: ProjectStore;
  tasks: TaskStore;
  /** Counts runs as agent work, so an update waits for them. */
  tracker?: Runs | undefined;
  query?: RunQuery;
  /** Asks Claude Code for its models: a stand-in in tests. */
  askClaudeModels?: AskClaudeModels | undefined;
  /** Claude Code to start, instead of looking for one. */
  claudePath?: string | undefined;
  /** Looks for an installed Claude Code before each start. */
  findClaudePath?: () => Promise<string | undefined>;
  env?: Record<string, string | undefined>;
  /** How Codex starts: a stand-in program or process in tests. */
  codex?: Partial<Pick<CodexAccess, 'path' | 'spawn'>>;
  /** How ACP agents start: stand-ins in tests. */
  acp?: AcpStart;
  now?: () => Date;
  /** The folder queued runs' worktrees go in. Without it, nothing queues. */
  worktrees?: string | undefined;
  /** The connections the user added, each with its own sign-in folder. */
  connections: ConnectionFinder;
  /** Who each project works as, which picks a run's connection. */
  identities: IdentityStore;
  /** Ariadne's data folder, where each identity's `gh` folder is. */
  dataFolder?: string | undefined;
  /** Keys to the MCP server for runs whose identity has its own browser. */
  agentKeys?: AgentKeys | undefined;
  /** How cloud runs start Claude Code and ask how it is signed in: stand-ins in tests. */
  cloud?: CloudStandIns;
  /** How long closing waits for working runs to stop; tests shorten it. */
  shutdownWaitMs?: number;
  /** Where the tokens runs spend are kept. */
  usage?: UsageStore | undefined;
  /** A project's instructions, which every run in it follows. */
  instructions?: InstructionsOf | undefined;
  /** Both Memory pages, which every run gets (see `ProjectMemoryStore`). */
  memories?: MemoriesOf | undefined;
  /** Each project's shared folder, which every run in it can read and write. */
  sharedFolders?:
    Pick<SharedFolders, 'pathOf' | 'check' | 'forRun'> | undefined;
}
