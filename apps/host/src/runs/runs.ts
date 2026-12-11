import {
  cloudAllowed,
  hasCloud,
  identityConnection,
  isAddedConnection,
  type AgentRun,
  type CloudReadiness,
  type RunEvent,
  type RunFile,
  type RunHarness,
  type RunModel,
  type RunPermissionMode,
  type RunReviewDetails,
  type RunWhere,
} from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../db/index.ts';
import { branchName } from '../git.ts';
import type { ProjectStore } from '../projects.ts';
import type { TaskStore } from '../tasks/store.ts';
import {
  claudeEnv,
  defaultQuery,
  type RunQuery,
} from '../claude-code/claude-code.ts';
import { RunQueue } from './queue/queue.ts';
import { RunRecords, type RunChange } from './records/records.ts';
import { runTitle } from './records/text.ts';
import { RunReview } from './review/review.ts';
import { RunError } from './run-error.ts';
import { findClaude } from '../claude-code/claude-program.ts';
import { codexAccess, type CodexAccess } from '../codex/codex.ts';
import { ANTIGRAVITY_CLI, COPILOT_CLI, GEMINI_CLI } from '../acp/acp-agents.ts';
import { acpAccess, type AcpStart } from '../acp/acp-access.ts';
import { AcpHarness } from './harness/acp.ts';
import { ClaudeHarness } from './harness/claude.ts';
import { CloudHarness } from './harness/cloud.ts';
import { CodexCloudHarness } from './harness/codex-cloud.ts';
import type { OpenTerminal } from './harness/terminal.ts';
import type { RunStatus as AuthStatusRun } from '../claude-code/claude-sign-in.ts';
import { CloudReturns } from './cloud/returns.ts';
import { ModelLists } from './harness/model-lists.ts';
import {
  checkCloudStart,
  type CloudBase,
  CLOUD_NOT_ALLOWED,
  cloudReadiness,
  pushForCloud,
} from './cloud/readiness.ts';
import { CodexHarness } from './harness/codex.ts';
import type { Harness } from './harness/harness.ts';
import { checkFolder, folderFor } from './folders/folders.ts';
import { Sessions } from './session/session.ts';
import type { Runs } from './tracker.ts';
import type { AgentEndpoint, AgentKeys } from '../agent-keys.ts';
import { IdentityStore } from '../identities/store.ts';
import {
  gitAsEnv,
  gitAsOf,
  gitHubFolder,
  pushAs,
  readGitAs,
  type GitAs,
} from '../identities/git-as.ts';
import {
  connectionEnv,
  type ConnectionFinder,
  type Env,
} from '../ai/sign-in-folder.ts';

export type { RunChange, RunQuery };

export interface StartRun {
  projectId: string;
  folder?: string | undefined;
  taskId?: string | undefined;
  prompt: string;
  harness?: RunHarness | undefined;
  model?: string | undefined;
  permissionMode: RunPermissionMode;
  /** Wait in the queue and work on a new branch in its own worktree. */
  queue?: boolean | undefined;
  /** Queue the same prompt for a second agent too, as a pair to compare. */
  alsoRun?: { harness: RunHarness; model?: string | undefined } | undefined;
  /** Works in a cloud session instead of on this computer. */
  where?: RunWhere | undefined;
}

/**
 * Agent runs (Claude Code, Codex or an ACP agent) in project folders. The host owns them: they keep going
 * when windows close, count as agent work so an update waits for them, and
 * are stored with every message so they can be read back. A run that was
 * working when the host stopped becomes `interrupted`; a reply resumes its
 * agent's session.
 */
export class AgentRuns {
  readonly #projects: ProjectStore;
  readonly #tasks: TaskStore;
  readonly #now: () => Date;
  readonly #records: RunRecords;
  readonly #sessions: Sessions;
  readonly #queue: RunQueue;
  readonly #review: RunReview;
  readonly #harnesses: Record<RunHarness, Harness>;
  readonly #claude: ClaudeHarness;
  readonly #cloud: { claude: CloudHarness; codex: CodexCloudHarness };
  readonly #returns: CloudReturns;
  readonly #connections: ConnectionFinder;
  readonly #identities: IdentityStore;
  readonly #dataFolder: string | undefined;
  readonly #agentKeys: AgentKeys | undefined;
  readonly #models: ModelLists;
  #closed = false;

  constructor({
    db,
    projects,
    tasks,
    tracker,
    query = defaultQuery,
    claudePath = process.env['ARIADNE_CLAUDE_PATH'] || undefined,
    findClaudePath = findClaude,
    env = claudeEnv(process.env),
    codex = {},
    acp = {},
    now = () => new Date(),
    worktrees,
    connections = { find: () => undefined },
    identities = new IdentityStore({ db, connections }),
    dataFolder,
    agentKeys,
    cloud = {},
  }: {
    db: WorkspaceDb;
    projects: ProjectStore;
    tasks: TaskStore;
    /** Counts runs as agent work, so an update waits for them. */
    tracker?: Runs | undefined;
    query?: RunQuery;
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
    connections?: ConnectionFinder;
    /** Who each project works as, which picks a run's connection. */
    identities?: IdentityStore;
    /** Ariadne's data folder, where each identity's `gh` folder is. */
    dataFolder?: string | undefined;
    /** Keys to the MCP server for runs whose identity has its own browser. */
    agentKeys?: AgentKeys | undefined;
    /** How cloud runs start Claude Code and ask how it is signed in: stand-ins in tests. */
    cloud?: { terminal?: OpenTerminal; authStatus?: AuthStatusRun };
  }) {
    this.#dataFolder = dataFolder;
    this.#agentKeys = agentKeys;
    this.#connections = connections;
    this.#identities = identities;
    this.#projects = projects;
    this.#tasks = tasks;
    this.#now = now;
    this.#records = new RunRecords({
      db,
      now,
      pendingOf: (id) => this.#sessions.pending(id),
    });
    this.#claude = new ClaudeHarness({
      query,
      // Looked for at each start, so installing Claude Code needs no restart.
      path: claudePath ? () => Promise.resolve(claudePath) : findClaudePath,
      env,
    });
    const codexStart = codexAccess(codex);
    this.#cloud = {
      claude: new CloudHarness({
        path: claudePath ? () => Promise.resolve(claudePath) : findClaudePath,
        env,
        terminal: cloud.terminal,
        authStatus: cloud.authStatus,
      }),
      codex: new CodexCloudHarness(codexStart),
    };
    this.#harnesses = {
      claude: this.#claude,
      codex: new CodexHarness(codexStart),
      gemini: new AcpHarness(acpAccess(GEMINI_CLI, acp)),
      antigravity: new AcpHarness(acpAccess(ANTIGRAVITY_CLI, acp)),
      copilot: new AcpHarness(acpAccess(COPILOT_CLI, acp)),
    };
    this.#models = new ModelLists(this.#harnesses);
    this.#sessions = new Sessions({
      records: this.#records,
      tracker,
      harnessOf: (row) =>
        row.where === 'cloud' && hasCloud(row.harness)
          ? this.#cloud[row.harness]
          : this.#harnesses[row.harness],
      now,
      closed: () => this.#closed,
      onEnd: () => this.#queue.pump(),
      envOf: (row) => this.#envOf(row),
      namesIdentities: () => this.#identities.setup().identities.length > 1,
      mcpOf: (row) => this.#mcpOf(row.identityId),
    });
    this.#queue = new RunQueue({
      db,
      records: this.#records,
      sessions: this.#sessions,
      projects,
      now,
      closed: () => this.#closed,
      worktrees,
      assignIdentity: (id) => this.#assignIdentity(id),
    });
    this.#review = new RunReview({
      records: this.#records,
      gitEnvOf: (row) => this.#gitEnvOf(readGitAs(row.gitAs)),
      working: (id) => this.#sessions.isLive(id) || this.#queue.isStarting(id),
    });
    this.#returns = new CloudReturns({
      db,
      records: this.#records,
      now,
      worktrees,
      gitEnvOf: (row) => this.#gitEnvOf(readGitAs(row.gitAs)),
      busy: (id) => this.#sessions.isLive(id) || this.#review.isSettling(id),
      closed: () => this.#closed,
    });
    this.#returns.schedule();
    this.#sessions.interruptStale();
    // Runs left in the queue by the last host start when there is room.
    queueMicrotask(() => this.#queue.pump());
  }

  onChange(listener: (change: RunChange) => void): () => void {
    return this.#records.onChange(listener);
  }

  /** Runs, newest first, of one project or task when given. */
  list(
    filter: {
      projectId?: string | undefined;
      taskId?: string | undefined;
    } = {},
  ): AgentRun[] {
    return this.#records.list(filter);
  }

  /** The runs that need a look: waiting on the user, or ended after `since`. */
  attention(since: string): AgentRun[] {
    return this.#records.attention(since);
  }

  get(id: string): AgentRun {
    return this.#records.get(id);
  }

  /** A run's events after `after` (or before `before`) a page at a time. */
  read(
    id: string,
    after = 0,
    before?: number,
  ): { run: AgentRun; events: RunEvent[]; more: boolean; files: RunFile[] } {
    return this.#records.read(id, after, before);
  }

  /** The models a harness offers, its default first. */
  models(harness: RunHarness): Promise<RunModel[]> {
    return this.#models.of(harness);
  }

  /** Starts an agent in one of the project's folders. */
  async start(params: StartRun): Promise<AgentRun> {
    this.#refuseIfClosed();
    const folder = await folderFor(
      this.#projects,
      params.projectId,
      params.folder,
    );
    this.#refuseIfClosed();
    if (params.taskId !== undefined) {
      // A run belongs with its task: the task's list and its project's home.
      const task = this.#tasks.get(params.taskId);
      if (task.projectId !== null && task.projectId !== params.projectId)
        throw new RunError('The task is in another project');
    }
    if (params.alsoRun && !params.queue)
      throw new RunError('Only queued runs can run on two agents');
    let cloudBase: CloudBase | undefined;
    if (params.where === 'cloud') {
      cloudBase = await checkCloudStart(
        params,
        this.#projects.get(params.projectId),
        folder,
      );
      this.#refuseIfClosed();
    }
    if (params.queue) {
      await this.#queue.checkFolder(folder);
      this.#refuseIfClosed();
    }
    const id = randomUUID();
    const partner = params.alsoRun ? randomUUID() : null;
    this.#insert(id, params, { folder, pairedWith: partner, cloudBase });
    if (params.alsoRun && partner !== null)
      this.#insert(
        partner,
        {
          ...params,
          harness: params.alsoRun.harness,
          model: params.alsoRun.model,
          alsoRun: undefined,
        },
        { folder, pairedWith: id },
      );
    this.#records.append(id, [{ kind: 'user', text: params.prompt }]);
    if (partner !== null)
      this.#records.append(partner, [{ kind: 'user', text: params.prompt }]);
    if (params.queue) {
      const run = this.#records.announce(id);
      if (partner !== null) this.#records.announce(partner);
      this.#queue.pump();
      return run;
    }
    this.#assignIdentity(id);
    this.#sessions.launch(this.#records.require(id), params.prompt);
    return this.#records.announce(id);
  }

  /** Looks once for work that open cloud runs pushed to GitHub. */
  checkCloud(): Promise<void> {
    return this.#returns.check();
  }

  /** Whether a run in the project's folder can go to the cloud. */
  async cloudReadiness(
    projectId: string,
    folder?: string,
  ): Promise<CloudReadiness> {
    return cloudReadiness(await folderFor(this.#projects, projectId, folder));
  }

  /** Pushes the folder's branch as the project's identity, for a cloud run. */
  async pushForCloud(
    projectId: string,
    folder?: string,
  ): Promise<CloudReadiness> {
    const path = await folderFor(this.#projects, projectId, folder);
    const identity = this.#identities.resolve(
      this.#projects.get(projectId).identityId,
    );
    const as = gitAsOf(
      identity,
      identity.id === this.#identities.setup().defaultId,
    );
    return pushForCloud(path, pushAs(as, this.#gitEnvOf(as)));
  }

  /** How many queued runs work at the same time. */
  queueLimit(): number {
    return this.#queue.limit();
  }

  setQueueLimit(limit: number): number {
    return this.#queue.setLimit(limit);
  }

  /**
   * A queued run's changes against where its branch started, its summary
   * and its last test output.
   */
  review(id: string): Promise<RunReviewDetails> {
    return this.#review.review(id);
  }

  /**
   * Accepts a queued run's work, keeping its branch; with `pullRequest`,
   * also opens a pull request for it.
   */
  accept(id: string, pullRequest: boolean): Promise<AgentRun> {
    return this.#review.accept(id, pullRequest);
  }

  /** Throws a queued run's work away: its worktree and its branch. */
  discard(id: string): Promise<AgentRun> {
    return this.#review.discard(id);
  }

  /** Keeps one run of a pair and discards the other's work. */
  keep(id: string): Promise<AgentRun> {
    return this.#review.keep(id);
  }

  /**
   * Sends a reply. A working run gets it as its next message, and pending
   * permission requests are declined so Claude reads it; any other run
   * resumes its session with it.
   */
  async reply(id: string, text: string): Promise<AgentRun> {
    this.#refuseIfClosed();
    this.#refuseReply(id);
    if (await this.#sessions.send(id, text)) return this.get(id);
    this.#refuseIfClosed();
    // A queued run goes back through the queue: sent back for changes.
    const now = this.#records.require(id);
    if (now.branch !== null && now.where !== 'cloud')
      return this.#queue.requeue(id, text);
    await checkFolder(this.#projects, this.#records.require(id));
    this.#refuseIfClosed();
    if (this.#sessions.isLive(id)) return this.reply(id, text); // Another reply won.
    // Accepted or discarded meanwhile; work back from the cloud still waits.
    this.#refuseReply(id);
    const row = this.#records.require(id);
    this.#records.update(id, { status: 'running', error: null, endedAt: null });
    this.#records.append(id, [{ kind: 'user', text }]);
    this.#sessions.launch(
      this.#records.require(id),
      text,
      row.sessionId ?? undefined,
    );
    return this.#records.announce(id);
  }

  /** Refuses a reply to work already settled or being settled. */
  #refuseReply(id: string): void {
    const row = this.#records.require(id);
    if (row.review === 'accepted' || row.review === 'discarded')
      throw new RunError(
        `This run’s work was already ${row.review}. Start a new run to go on.`,
      );
    if (this.#review.isSettling(id))
      throw new RunError('This run’s work is being accepted or discarded');
    if (
      row.where === 'cloud' &&
      (row.projectId === null ||
        !hasCloud(row.harness) ||
        !cloudAllowed(this.#projects.get(row.projectId), row.harness))
    )
      throw new RunError(CLOUD_NOT_ALLOWED);
  }

  /** Stops a working run; does nothing to one that is not working. */
  async stop(id: string): Promise<AgentRun> {
    const row = this.#records.require(id);
    if (row.status === 'queued') return this.#queue.withdraw(row);
    await this.#sessions.stop(id);
    return this.get(id);
  }

  /** Answers a permission request. False when it was no longer waiting. */
  answer(
    id: string,
    requestId: string,
    allow: boolean,
    message?: string,
  ): boolean {
    this.#records.require(id);
    return this.#sessions.answer(id, requestId, { allow, message });
  }

  /**
   * Ends every working run for shutdown: each becomes `interrupted`, and a
   * reply later resumes it. Waits a little for Claude Code to exit.
   */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#returns.stop();
    await this.#sessions.close();
  }

  /** Stores a new run, queued or about to start, maybe one of a pair. */
  #insert(
    id: string,
    params: StartRun,
    {
      folder,
      pairedWith,
      cloudBase,
    }: {
      folder: string;
      pairedWith: string | null;
      cloudBase?: CloudBase | undefined;
    },
  ): void {
    const now = this.#now().toISOString();
    const title = runTitle(params.prompt);
    this.#records.insert({
      id,
      projectId: params.projectId,
      taskId: params.taskId ?? null,
      folder,
      title,
      harness: params.harness ?? 'claude',
      // A cloud session picks its own model, on claude.ai or Codex Cloud.
      model: params.where === 'cloud' ? null : (params.model ?? null),
      where: params.where ?? 'computer',
      permissionMode: params.permissionMode,
      status: params.queue ? 'queued' : 'running',
      pairedWith,
      createdAt: now,
      updatedAt: now,
      // Where a cloud run's work is compared from once it comes back.
      baseCommit: cloudBase?.head ?? null,
      baseBranch: cloudBase?.branch ?? null,
      ...(params.queue
        ? {
            branch: branchName(title, id),
            queuedPrompt: params.prompt,
            queuedAt: now,
          }
        : {}),
    });
  }

  /**
   * Records who a run works as when it first starts (a queued one when its
   * turn comes, not when it was queued): its project's identity, and that
   * identity's connection for the run's agent. A run that has started
   * keeps both, since its session lives in that connection's folder.
   */
  #assignIdentity(id: string): void {
    const row = this.#records.require(id);
    if (row.identityId !== null || row.sessionId !== null) return;
    const project =
      row.projectId === null
        ? undefined
        : this.#projects.list().find((p) => p.id === row.projectId);
    const identity = this.#identities.resolve(project?.identityId ?? null);
    const isDefault = identity.id === this.#identities.setup().defaultId;
    const connection = identityConnection(identity, row.harness);
    this.#records.update(id, {
      identityId: identity.id,
      identityName: identity.name,
      gitAs: JSON.stringify(gitAsOf(identity, isDefault)),
      connection: isAddedConnection(connection) ? connection : null,
    });
  }

  /**
   * What a run sets over its agent's environment: its connection's sign-in
   * folder and its identity's Git and GitHub. Undefined once its connection
   * is removed.
   */
  #envOf(row: {
    connection: string | null;
    gitAs: string | null;
  }): Env | undefined {
    const connection = connectionEnv(this.#connections, row.connection);
    return (
      connection && { ...this.#gitEnvOf(readGitAs(row.gitAs)), ...connection }
    );
  }

  /**
   * A key of the run's own to Ariadne's MCP server when its identity names
   * a browser profile, so the tabs its agent opens use it. The identity is
   * read at each start of the agent: a change applies from the next reply.
   */
  #mcpOf(identityId: string | null): AgentEndpoint | undefined {
    if (!this.#agentKeys || identityId === null) return undefined;
    if (!this.#identities.has(identityId)) return undefined;
    const profile = this.#identities.resolve(identityId).browserProfile;
    return profile === null
      ? undefined
      : this.#agentKeys.issue({ browserProfile: profile });
  }

  /** What a run's identity sets over Git and `gh`'s environment. */
  #gitEnvOf(as: GitAs | undefined): Env {
    if (!as) return {};
    return gitAsEnv(as, {
      inherited: process.env,
      gitHubFolder:
        this.#dataFolder === undefined
          ? undefined
          : gitHubFolder(this.#dataFolder, as.identityId),
    });
  }

  #refuseIfClosed(): void {
    if (this.#closed) throw new RunError('The host is shutting down');
  }
}
