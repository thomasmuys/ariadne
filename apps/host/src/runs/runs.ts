import type {
  AgentRun,
  ClaudeSignIn,
  RunEvent,
  RunFile,
  RunHarness,
  RunModel,
  RunPermissionMode,
  RunReviewDetails,
} from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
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
import { codexEnv, spawnCodex, type SpawnCodex } from '../codex/codex.ts';
import { findCodex } from '../codex/codex-program.ts';
import {
  ANTIGRAVITY_CLI,
  GEMINI_CLI,
  acpEnv,
  type AcpAgent,
} from '../acp/acp-agents.ts';
import {
  findAgent,
  findNode,
  programFor,
  spawnAgent,
  type AgentProgram,
  type SpawnAgent,
} from '../acp/acp-program.ts';
import { AcpHarness } from './harness/acp.ts';
import { ClaudeHarness } from './harness/claude.ts';
import { CodexHarness } from './harness/codex.ts';
import type { Harness } from './harness/harness.ts';
import { checkFolder, folderFor } from './folders/folders.ts';
import { Sessions } from './session/session.ts';
import type { Runs } from './tracker.ts';

export type { RunChange, RunQuery };

/** How long an empty model list is kept before the harness is asked again. */
const EMPTY_MODELS_MS = 60_000;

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
}

/** How ACP agents start: stand-ins in tests. */
export interface AcpStart {
  find?: (agent: AcpAgent) => Promise<AgentProgram | undefined>;
  spawn?: SpawnAgent;
  /** The home folder whose agent settings are read. */
  home?: string;
  /** How long an agent may take to start. */
  openTimeoutMs?: number;
}

/**
 * An ACP agent's harness. `pathVariable` names a variable that gives the
 * program to start instead of looking for one (end-to-end runs).
 */
function acpHarness(
  agent: AcpAgent,
  pathVariable: string,
  start: AcpStart,
): AcpHarness {
  const { find } = start;
  const given = process.env[pathVariable] || undefined;
  return new AcpHarness({
    agent,
    // Looked for at each start, so installing the agent needs no restart.
    find: find
      ? () => find(agent)
      : given
        ? () => programFor(given, () => findNode())
        : () =>
            findAgent(
              agent.candidates({
                platform: process.platform,
                env: process.env,
                home: homedir(),
              }),
            ),
    spawn: start.spawn ?? spawnAgent,
    env: acpEnv(process.env),
    home: start.home,
    openTimeoutMs: start.openTimeoutMs,
  });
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
  /** A sign-in check on its way, which windows asking meanwhile share. */
  #signIn: Promise<ClaudeSignIn> | undefined;
  /** Each harness's models: a list on its way, or kept once it came. */
  readonly #models = new Map<RunHarness, Promise<RunModel[]>>();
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
    codexPath = process.env['ARIADNE_CODEX_PATH'] || undefined,
    acp = {},
    now = () => new Date(),
    worktrees,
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
    codex?: {
      path?: () => Promise<string | undefined>;
      spawn?: SpawnCodex;
    };
    /** Codex to start, instead of looking for one. */
    codexPath?: string | undefined;
    /** How ACP agents start: stand-ins in tests. */
    acp?: AcpStart;
    now?: () => Date;
    /** The folder queued runs' worktrees go in. Without it, nothing queues. */
    worktrees?: string | undefined;
  }) {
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
    this.#harnesses = {
      claude: this.#claude,
      codex: new CodexHarness({
        path:
          codex.path ??
          (codexPath ? () => Promise.resolve(codexPath) : () => findCodex()),
        spawn: codex.spawn ?? spawnCodex,
        env: codexEnv(process.env),
      }),
      gemini: acpHarness(GEMINI_CLI, 'ARIADNE_GEMINI_PATH', acp),
      antigravity: acpHarness(ANTIGRAVITY_CLI, 'ARIADNE_ANTIGRAVITY_PATH', acp),
    };
    this.#sessions = new Sessions({
      records: this.#records,
      tracker,
      harnesses: this.#harnesses,
      now,
      closed: () => this.#closed,
      onEnd: () => this.#queue.pump(),
    });
    this.#queue = new RunQueue({
      db,
      records: this.#records,
      sessions: this.#sessions,
      projects,
      now,
      closed: () => this.#closed,
      worktrees,
    });
    this.#review = new RunReview({
      records: this.#records,
      working: (id) => this.#sessions.isLive(id) || this.#queue.isStarting(id),
    });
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

  /** A run's events after `after`, a page at a time, and its files. */
  read(
    id: string,
    after = 0,
  ): { run: AgentRun; events: RunEvent[]; more: boolean; files: RunFile[] } {
    return this.#records.read(id, after);
  }

  /**
   * The models a harness offers, its default first. Windows asking at once
   * share one answer, and a list is kept, so the picker does not start
   * Codex each time; an empty one only for a minute, until it is installed.
   */
  models(harness: RunHarness): Promise<RunModel[]> {
    const kept = this.#models.get(harness);
    if (kept) return kept;
    const asked = this.#harnesses[harness].models().then(
      (models) => {
        if (models.length === 0)
          setTimeout(
            () => this.#forget(harness, asked),
            EMPTY_MODELS_MS,
          ).unref();
        return models;
      },
      (error: unknown) => {
        this.#forget(harness, asked);
        throw error;
      },
    );
    this.#models.set(harness, asked);
    return asked;
  }

  /**
   * Whether Claude Code is signed in to the user's subscription. Asked
   * afresh each time, since signing in happens in a terminal; checks asked
   * for while one is on its way share its answer.
   */
  claudeSignIn(): Promise<ClaudeSignIn> {
    this.#signIn ??= this.#claude.signIn().finally(() => {
      this.#signIn = undefined;
    });
    return this.#signIn;
  }

  #forget(harness: RunHarness, list: Promise<RunModel[]>): void {
    if (this.#models.get(harness) === list) this.#models.delete(harness);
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
    if (params.queue) {
      await this.#queue.checkFolder(folder);
      this.#refuseIfClosed();
    }
    const id = this.#insert(params, folder);
    this.#records.append(id, [{ kind: 'user', text: params.prompt }]);
    if (params.queue) {
      const run = this.#records.announce(id);
      this.#queue.pump();
      return run;
    }
    this.#sessions.launch(this.#records.require(id), params.prompt);
    return this.#records.announce(id);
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

  /**
   * Sends a reply. A working run gets it as its next message, and pending
   * permission requests are declined so Claude reads it; any other run
   * resumes its session with it.
   */
  async reply(id: string, text: string): Promise<AgentRun> {
    this.#refuseIfClosed();
    const asked = this.#records.require(id);
    if (asked.review === 'accepted' || asked.review === 'discarded')
      throw new RunError(
        `This run’s work was already ${asked.review}. Start a new run to go on.`,
      );
    if (this.#review.isSettling(id))
      throw new RunError('This run’s work is being accepted or discarded');
    if (await this.#sessions.send(id, text)) return this.get(id);
    this.#refuseIfClosed();
    // A queued run goes back through the queue: sent back for changes.
    if (this.#records.require(id).branch !== null)
      return this.#queue.requeue(id, text);
    await checkFolder(this.#projects, this.#records.require(id));
    this.#refuseIfClosed();
    if (this.#sessions.isLive(id)) return this.reply(id, text); // Another reply won.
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
    await this.#sessions.close();
  }

  /** Stores a new run, queued or about to start. Returns its id. */
  #insert(params: StartRun, folder: string): string {
    const now = this.#now().toISOString();
    const id = randomUUID();
    const title = runTitle(params.prompt);
    this.#records.insert({
      id,
      projectId: params.projectId,
      taskId: params.taskId ?? null,
      folder,
      title,
      harness: params.harness ?? 'claude',
      model: params.model ?? null,
      permissionMode: params.permissionMode,
      status: params.queue ? 'queued' : 'running',
      createdAt: now,
      updatedAt: now,
      ...(params.queue
        ? {
            branch: branchName(title, id),
            queuedPrompt: params.prompt,
            queuedAt: now,
          }
        : {}),
    });
    return id;
  }

  #refuseIfClosed(): void {
    if (this.#closed) throw new RunError('The host is shutting down');
  }
}
