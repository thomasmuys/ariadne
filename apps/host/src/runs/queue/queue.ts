import { RunQueueLimit, type AgentRun } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorkspaceDb } from '../../db/index.ts';
import { workspaceMeta } from '../../db/schema.ts';
import { addWorktree, GitError } from '../../git.ts';
import { folderExists, type ProjectStore } from '../../projects.ts';
import { RpcError } from '../../rpc.ts';
import type { RunRecords, RunRow } from '../records/records.ts';
import { cap, MAX_ERROR_CHARS, thrownText } from '../records/text.ts';
import { RunError } from '../run-error.ts';
import { checkFolder, type RunShared } from '../folders/folders.ts';
import type { Sessions } from '../session/session.ts';
import { gitWork, repositoryFor } from '../git/git-work.ts';

/** How many queued runs work at once when the user has not said. */
const DEFAULT_QUEUE_LIMIT = 2;
const QUEUE_LIMIT_KEY = 'runs.queueLimit';

/**
 * Runs that wait their turn, then work on a branch of their own in their
 * own worktree, a set number at a time.
 */
export class RunQueue {
  readonly #db: WorkspaceDb;
  readonly #records: RunRecords;
  readonly #sessions: Sessions;
  readonly #projects: ProjectStore;
  readonly #now: () => Date;
  readonly #closed: () => boolean;
  /** Where queued runs get their worktrees; no queue without it. */
  readonly #worktrees: string | undefined;
  /** Queued runs whose worktree is being set up. */
  readonly #starting = new Set<string>();
  readonly #assignIdentity: (id: string) => void;
  readonly #shared: RunShared;

  constructor(options: {
    db: WorkspaceDb;
    records: RunRecords;
    sessions: Sessions;
    projects: ProjectStore;
    now: () => Date;
    /** True once the host is shutting down: nothing more starts. */
    closed: () => boolean;
    worktrees: string | undefined;
    /** Each project's shared folder, which a run starting is told of. */
    shared: RunShared;
    /** Records who a run works as, as it first starts. */
    assignIdentity: (id: string) => void;
  }) {
    this.#assignIdentity = options.assignIdentity;
    this.#db = options.db;
    this.#records = options.records;
    this.#sessions = options.sessions;
    this.#projects = options.projects;
    this.#now = options.now;
    this.#closed = options.closed;
    this.#worktrees = options.worktrees;
    this.#shared = options.shared;
  }

  /** How many queued runs work at the same time. */
  limit(): number {
    const row = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, QUEUE_LIMIT_KEY))
      .get();
    const parsed = RunQueueLimit.safeParse(Number(row?.value));
    return parsed.success ? parsed.data : DEFAULT_QUEUE_LIMIT;
  }

  setLimit(limit: number): number {
    const value = RunQueueLimit.parse(limit);
    this.#db
      .insert(workspaceMeta)
      .values({ key: QUEUE_LIMIT_KEY, value: String(value) })
      .onConflictDoUpdate({
        target: workspaceMeta.key,
        set: { value: String(value) },
      })
      .run();
    this.pump();
    return value;
  }

  /** Refuses a folder a queued run could not get a branch of its own in. */
  async checkFolder(folder: string): Promise<void> {
    if (this.#worktrees === undefined)
      throw new RunError('This host cannot queue runs');
    if (!(await repositoryFor(folder)))
      throw new RunError(
        'Queued runs work on their own Git branch, so the folder must be in a Git repository with at least one commit',
      );
  }

  /** Whether the run's worktree is being set up for its turn. */
  isStarting(id: string): boolean {
    return this.#starting.has(id);
  }

  /** Starts queued runs, oldest first, while there is room. */
  pump(): void {
    const worktrees = this.#worktrees;
    if (this.#closed() || worktrees === undefined) return;
    const free = this.limit() - this.#busy();
    if (free <= 0) return;
    const next = this.#records
      .queued()
      .filter((id) => !this.#starting.has(id))
      .slice(0, free);
    for (const id of next) {
      this.#starting.add(id);
      void this.#begin(id, worktrees).finally(() => {
        this.#starting.delete(id);
        this.pump();
      });
    }
  }

  /** Puts a queued run back in the queue with the user's reply. */
  requeue(id: string, text: string): AgentRun {
    const row = this.#records.require(id);
    this.#records.append(id, [{ kind: 'user', text }]);
    if (row.status === 'queued') {
      // Not started yet: it gets both messages at once.
      this.#records.update(id, {
        queuedPrompt: row.queuedPrompt
          ? `${row.queuedPrompt}\n\n${text}`
          : text,
      });
      return this.#records.announce(id);
    }
    this.#records.update(id, {
      status: 'queued',
      queuedPrompt: text,
      queuedAt: this.#now().toISOString(),
      review: null,
      error: null,
      endedAt: null,
    });
    const run = this.#records.announce(id);
    this.pump();
    return run;
  }

  /** Takes a run that has not started yet out of the queue. */
  withdraw(row: RunRow): AgentRun {
    this.#records.note(row.id, 'Taken out of the queue.');
    this.#records.update(row.id, {
      status: 'stopped',
      queuedPrompt: null,
      endedAt: this.#now().toISOString(),
      // Work from an earlier turn still waits for review.
      review: row.worktree === null ? null : 'pending',
    });
    return this.#records.announce(row.id);
  }

  /** Live queued runs, and those being set up. */
  #busy(): number {
    const working = this.#records
      .working()
      .filter((row) => row.branch !== null).length;
    return working + this.#starting.size;
  }

  /** A queued run's turn: makes its worktree if needed and starts it. */
  async #begin(id: string, worktrees: string): Promise<void> {
    try {
      const row = this.#records.require(id);
      if (row.status !== 'queued') return;
      await checkFolder(this.#projects, row, this.#shared);
      await this.#prepareWorktree(row, worktrees);
      this.#launch(id);
    } catch (error) {
      this.#failStart(id, error);
    }
  }

  /** Makes the run's worktree on its first turn; checks it is still there later. */
  async #prepareWorktree(row: RunRow, worktrees: string): Promise<void> {
    if (row.worktree !== null) {
      if (!(await folderExists(row.workdir ?? row.worktree)))
        throw new RunError(`The run’s worktree ${row.worktree} is not there`);
      return;
    }
    const repository = await repositoryFor(row.folder);
    if (!repository)
      throw new RunError('The folder is no longer in a Git repository');
    const dir = join(worktrees, row.id);
    await mkdir(worktrees, { recursive: true });
    await gitWork(() =>
      addWorktree(repository.root, dir, row.branch!, repository.head),
    );
    const workdir = repository.prefix ? join(dir, repository.prefix) : dir;
    this.#records.update(row.id, {
      worktree: dir,
      workdir,
      baseCommit: repository.head,
      baseBranch: repository.branch,
    });
    if (!(await folderExists(workdir)))
      throw new RunError(
        `The folder has no files in Git yet, so the run’s copy has no ${repository.prefix} folder. Commit it first, or link the repository’s top folder.`,
      );
  }

  /** Starts Claude Code for a queued run whose worktree is ready. */
  #launch(id: string): void {
    const row = this.#records.require(id);
    if (row.status !== 'queued') {
      // Taken out of the queue while its worktree was being made.
      if (row.review === null && !this.#sessions.isLive(id))
        this.#records.update(id, { review: 'pending' });
      this.#records.announce(id);
      return;
    }
    if (this.#closed()) return;
    const prompt = row.queuedPrompt ?? '';
    this.#assignIdentity(id);
    this.#records.update(id, {
      status: 'running',
      queuedPrompt: null,
      error: null,
      endedAt: null,
      review: null,
    });
    this.#sessions.launch(
      this.#records.require(id),
      prompt,
      row.sessionId ?? undefined,
    );
    this.#records.announce(id);
  }

  /** A queued run that could not start fails, keeping any work for review. */
  #failStart(id: string, error: unknown): void {
    if (this.#closed() || !this.#records.exists(id)) return;
    const row = this.#records.require(id);
    if (row.status !== 'queued') return;
    this.#records.update(id, {
      status: 'failed',
      error: cap(
        error instanceof RpcError || error instanceof GitError
          ? error.message
          : `Could not start: ${thrownText(error)}`,
        MAX_ERROR_CHARS,
      ),
      queuedPrompt: null,
      endedAt: this.#now().toISOString(),
      review: row.worktree === null ? null : 'pending',
    });
    this.#records.announce(id);
  }
}
