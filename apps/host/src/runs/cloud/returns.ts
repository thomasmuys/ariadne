import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { and, eq } from 'drizzle-orm';
import type { Env } from '../../ai/sign-in-folder.ts';
import type { WorkspaceDb } from '../../db/index.ts';
import { agentRuns } from '../../db/schema.ts';
import { GitError, repositoryOf } from '../../git.ts';
import type { RunRecords, RunRow } from '../records/records.ts';
import { cap, MAX_ERROR_CHARS } from '../records/text.ts';
import {
  askedBranch,
  askedBranches,
  checkOutCloudWork,
  CloudBranchTaken,
  fetchCloudBranches,
  forkPoint,
  hasCommitsSince,
  sessionBranches,
  sessionKey,
  undoCloudWork,
  type CloudBranch,
} from './cloud-branch.ts';

/**
 * Brings a cloud run's work back for review. The host looks at GitHub for
 * open cloud runs when it starts and every few minutes while it runs, so
 * work done while the computer was off shows at the next start. Once the
 * session's branch has commits beyond where the run started, the branch
 * is checked out in a worktree of the run's own and the run waits for
 * review, as a queued run's work does: Keep branch, Open pull request or
 * Discard.
 */

/** How often open cloud runs are looked at while the host runs. */
export const CLOUD_CHECK_MS = 5 * 60_000;
/** How long after the host starts the first look waits. */
export const CLOUD_FIRST_CHECK_MS = 5_000;
/** Commits made this long before a run started may still be its own. */
const CLOCK_SLACK_MS = 60 * 60_000;

export interface CloudReturnsOptions {
  db: WorkspaceDb;
  records: RunRecords;
  now: () => Date;
  /** Where runs' worktrees go; nothing comes back without it. */
  worktrees: string | undefined;
  /** What the run's identity sets over Git, to fetch as it. */
  gitEnvOf: (row: RunRow) => Env;
  /** Whether the run is busy: a reply on its way, or being settled. */
  busy: (id: string) => boolean;
  closed: () => boolean;
}

export class CloudReturns {
  readonly #options: CloudReturnsOptions;
  /** The pass going on, which the next one and `close` wait for. */
  #pass: Promise<void> = Promise.resolve();
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Folders whose fetch failed, with the reason, said once per run. */
  readonly #said = new Map<string, string>();

  constructor(options: CloudReturnsOptions) {
    this.#options = options;
  }

  /** Looks now, then every `CLOUD_CHECK_MS`, until `stop`. */
  schedule(first = CLOUD_FIRST_CHECK_MS): void {
    if (this.#options.worktrees === undefined) return;
    this.#timer = setTimeout(() => {
      void this.check().finally(() => {
        if (!this.#options.closed()) this.schedule(CLOUD_CHECK_MS);
      });
    }, first);
    this.#timer.unref();
  }

  /** Stops looking, and waits for a look going on. */
  async stop(): Promise<void> {
    clearTimeout(this.#timer);
    await this.#pass;
  }

  /** Looks at every open cloud run once; one look at a time. */
  check(): Promise<void> {
    const next = this.#pass.then(() => this.#checkAll());
    this.#pass = next.catch((error: unknown) => {
      console.warn('[runs] could not check cloud runs', error);
    });
    return this.#pass;
  }

  async #checkAll(): Promise<void> {
    const { worktrees } = this.#options;
    if (worktrees === undefined || this.#options.closed()) return;
    const open = this.#options.db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.where, 'cloud'), eq(agentRuns.status, 'cloud')))
      .all()
      // Runs from before this check knew where they started are left out.
      .filter((row) => row.sessionId !== null && row.baseCommit !== null);
    // One fetch for the runs that share a repository.
    const byRoot = new Map<string, RunRow[]>();
    for (const row of open) {
      const root = (await repositoryOf(row.folder).catch(() => undefined))
        ?.root;
      if (!root) continue;
      byRoot.set(root, [...(byRoot.get(root) ?? []), row]);
    }
    for (const [root, rows] of byRoot) {
      if (this.#options.closed()) return;
      await this.#checkRepository(root, rows, worktrees);
    }
  }

  async #checkRepository(
    root: string,
    rows: RunRow[],
    worktrees: string,
  ): Promise<void> {
    const since = new Date(
      Math.min(...rows.map((row) => Date.parse(row.createdAt))) -
        CLOCK_SLACK_MS,
    ).toISOString();
    // Claude Code's sessions by the link on their commits, Codex's threads
    // by the branch their prompt named.
    const wanted = new Set(
      rows.flatMap((row) =>
        askedBranch(row) ? [] : [sessionKey(row.sessionId ?? '') ?? ''],
      ),
    );
    const asked = new Set(rows.flatMap((row) => askedBranch(row) ?? []));
    let branches: Map<string, CloudBranch>;
    let named: Map<string, CloudBranch>;
    try {
      // As the first run's identity: one fetch serves all runs here.
      await fetchCloudBranches(root, this.#options.gitEnvOf(rows[0]!));
      branches = await sessionBranches(root, since, wanted);
      named = await askedBranches(root, asked);
    } catch (error) {
      // Offline, or signed out of GitHub: said once, tried again later.
      this.#sayOnce(rows, `fetch:${root}`, error, 'fetch');
      return;
    }
    this.#said.delete(`fetch:${root}`);
    for (const row of rows) {
      const name = askedBranch(row);
      const key = sessionKey(row.sessionId ?? '');
      const cloud =
        name !== undefined
          ? named.get(name)
          : key === undefined
            ? undefined
            : branches.get(key);
      if (!cloud || cloud.head === row.cloudHead) continue;
      try {
        await this.#bringBack(row, root, cloud, worktrees);
      } catch (error) {
        this.#sayOnce([row], `run:${row.id}`, error, 'bring');
      }
    }
  }

  /** Checks out the session's latest work and puts the run up for review. */
  async #bringBack(
    row: RunRow,
    root: string,
    cloud: CloudBranch,
    worktrees: string,
  ): Promise<void> {
    const base = await forkPoint(root, row.baseCommit!, cloud.head);
    if (!base || !(await hasCommitsSince(root, base, cloud.head))) return;
    if (!this.#stillOpen(row)) return;
    const repository = await repositoryOf(row.folder);
    const dir = row.worktree ?? join(worktrees, row.id);
    const exists = row.worktree !== null;
    if (!exists) await mkdir(worktrees, { recursive: true });
    await checkOutCloudWork(root, { dir, exists }, cloud);
    // Replied to, stopped or deleted while Git worked: the answer is old.
    if (!this.#stillOpen(row)) {
      if (!exists) await undoCloudWork(root, dir, cloud.branch);
      return;
    }
    const prefix = repository?.prefix ?? '';
    this.#options.records.update(row.id, {
      status: 'done',
      review: 'pending',
      branch: cloud.branch,
      worktree: dir,
      workdir: prefix ? join(dir, prefix) : dir,
      baseCommit: base,
      cloudHead: cloud.head,
      endedAt: this.#options.now().toISOString(),
    });
    this.#options.records.note(
      row.id,
      `The cloud session’s work on ${cloud.branch} is back for review.`,
    );
    this.#options.records.announce(row.id);
    this.#said.delete(`run:${row.id}`);
  }

  /**
   * Whether the run still waits on the cloud, with nothing else at work on
   * it, as this look found it. A reply that went out and came
   * back while Git worked leaves it waiting in the cloud again, but on newer
   * work: only an unchanged row (`updatedAt`) shows the answer is not old.
   */
  #stillOpen(row: RunRow): boolean {
    if (this.#options.closed() || !this.#options.records.exists(row.id))
      return false;
    const now = this.#options.records.require(row.id);
    return (
      now.status === 'cloud' &&
      now.updatedAt === row.updatedAt &&
      (now.review === null || now.review === 'pending') &&
      !this.#options.busy(row.id)
    );
  }

  /** Logs a problem and notes it on the runs, once until it changes. */
  #sayOnce(
    rows: RunRow[],
    key: string,
    error: unknown,
    step: 'fetch' | 'bring',
  ): void {
    const text =
      error instanceof GitError || error instanceof CloudBranchTaken
        ? error.message
        : String(error);
    if (this.#said.get(key) === text) return;
    this.#said.set(key, text);
    console.warn('[runs] could not bring back a cloud run’s work', text);
    const said =
      error instanceof CloudBranchTaken
        ? text
        : step === 'fetch'
          ? `Could not look on GitHub for the cloud session’s work: ${text}. Ariadne tries again every few minutes.`
          : `Could not bring the cloud session’s work back: ${text}`;
    for (const row of rows)
      if (this.#options.records.exists(row.id))
        this.#options.records.note(row.id, cap(said, MAX_ERROR_CHARS));
  }
}
