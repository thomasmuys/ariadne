import {
  MAX_RUN_DIFF_CHARS,
  type AgentRun,
  type RunEvent,
  type RunReviewDetails,
} from '@ariadne/contracts';
import {
  commitAll,
  deleteBranch,
  diffSince,
  gitAs,
  removeWorktree,
} from '../../git.ts';
import { copyRoot, copyState } from '../git/working-copy.ts';
import { openPullRequest } from '../../github.ts';
import { isCheckedOut } from '../cloud/cloud-branch.ts';
import { gitWork, repositoryFor } from '../git/git-work.ts';
import type { Env } from '../../ai/sign-in-folder.ts';
import { pushAs, readGitAs } from '../../identities/git-as.ts';
import type { RunRecords, RunRow } from '../records/records.ts';
import { RunError } from '../run-error.ts';

/**
 * A cloud run sent back to its session can still have earlier work kept or
 * discarded: it then stops waiting on the cloud.
 */
function settledStatus(row: RunRow): Partial<RunRow> {
  return row.status === 'cloud' ? { status: 'done' } : {};
}

/** Longest pull request description, taken from the run's summary. */
const MAX_PR_BODY_CHARS = 20_000;

/**
 * Commands that look like running tests or checks, whose output a review
 * shows. Matched against a command the host already cut short.
 */
const TEST_COMMAND =
  /\b(?:test|tests|check|vitest|jest|pytest|mocha|rspec|phpunit|ctest|tox)\b/i;

/** Tools that run a shell command: Claude Code's and Codex's. */
const COMMAND_TOOLS = new Set(['Bash', 'Shell']);

/** The last test or check command in a run's tool calls, newest first. */
export function lastTestRun(
  events: readonly RunEvent[],
): RunReviewDetails['tests'] {
  const results = new Map<string, { text: string; isError: boolean }>();
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]!;
    if (event.kind === 'toolResult') {
      results.set(event.toolUseId, event);
      continue;
    }
    if (event.kind !== 'tool' || !COMMAND_TOOLS.has(event.name)) continue;
    const command = commandOf(event.input);
    if (!TEST_COMMAND.test(command)) continue;
    const result = results.get(event.toolUseId);
    if (!result) continue;
    return { command, output: result.text, isError: result.isError };
  }
  return null;
}

/** The command of a shell tool call from its stored input. */
function commandOf(input: string): string {
  try {
    const parsed = JSON.parse(input) as { command?: unknown };
    if (typeof parsed.command === 'string') return parsed.command;
  } catch {
    // Cut short: look at the text as it is.
  }
  return input;
}

/**
 * Reviewing the work of queued runs: its changes, summary and last tests,
 * then accepting it (keeping the branch, maybe as a pull request) or
 * discarding it.
 */
export class RunReview {
  readonly #records: RunRecords;
  readonly #worktrees: string | undefined;
  readonly #working: (id: string) => boolean;
  readonly #gitEnvOf: (row: RunRow) => Env;
  /** Runs being accepted or discarded, so a second click waits its turn. */
  readonly #settling = new Set<string>();

  constructor(options: {
    records: RunRecords;
    worktrees: string | undefined;
    /** Whether the run is working or about to: its work is not ready yet. */
    working: (id: string) => boolean;
    /** What the run's identity sets over Git and `gh`'s environment. */
    gitEnvOf?: (row: RunRow) => Env;
  }) {
    this.#records = options.records;
    this.#worktrees = options.worktrees;
    this.#working = options.working;
    this.#gitEnvOf = options.gitEnvOf ?? (() => ({}));
  }

  /** Whether the run's work is being accepted or discarded now. */
  isSettling(id: string): boolean {
    return this.#settling.has(id);
  }

  /**
   * A queued run's changes against where its branch started, its summary
   * and its last test output.
   */
  async review(id: string): Promise<RunReviewDetails> {
    const row = this.#records.require(id);
    const { branch, baseCommit } = row;
    if (branch === null || baseCommit === null)
      throw new RunError('This run has no branch of its own to review');
    if (row.review === 'discarded')
      throw new RunError('This run’s work was discarded');
    if (this.#working(id))
      throw new RunError('Wait until the run stops working');
    const diff = await gitWork(async () => {
      if (row.worktree !== null) {
        await copyRoot(row, this.#worktrees);
        return diffSince(
          { worktree: row.worktree },
          baseCommit,
          MAX_RUN_DIFF_CHARS,
        );
      }
      const repository = await repositoryFor(row.folder);
      if (!repository)
        throw new RunError('The folder is no longer in a Git repository');
      return diffSince(
        { root: repository.root, branch },
        baseCommit,
        MAX_RUN_DIFF_CHARS,
      );
    });
    const events = this.#records.reviewEvents(id);
    const summary = events.findLast((event) => event.kind === 'result');
    return {
      summary: summary?.kind === 'result' ? summary.text || null : null,
      ...diff,
      tests: lastTestRun(events),
    };
  }

  /**
   * Accepts a queued run's work: commits what is left on its branch and
   * removes its worktree, keeping the branch. With `pullRequest`, pushes the
   * branch and opens a pull request.
   */
  async accept(id: string, pullRequest: boolean): Promise<AgentRun> {
    return this.#conclude(id, { pending: true }, async (row, root) => {
      const overlay = this.#gitEnvOf(row);
      const as = readGitAs(row.gitAs);
      const push = pushAs(as, overlay);
      // Refused before anything changes, so the work waits as it was.
      if (pullRequest && push.refusal) throw new RunError(push.refusal);
      await commitAll(row.worktree!, row.title, overlay);
      let url: string | null = null;
      if (pullRequest) {
        const summary = (await this.review(id)).summary ?? row.title;
        url = await openPullRequest(
          root,
          {
            base: row.baseBranch,
            branch: row.branch!,
            title: row.title,
            body: summary.slice(0, MAX_PR_BODY_CHARS),
          },
          push,
        );
      }
      await removeWorktree(root, row.worktree!);
      this.#records.update(id, {
        ...settledStatus(row),
        review: 'accepted',
        worktree: null,
        workdir: null,
        pullRequestUrl: url,
      });
      this.#records.note(
        id,
        url
          ? `Accepted: opened a pull request for ${row.branch}${as?.github ? ` as ${as.github}` : ''}.`
          : `Accepted: kept the branch ${row.branch}.`,
      );
    });
  }

  /**
   * Throws a queued run's work away: its worktree and its branch. A cloud
   * run's branch on GitHub is the user's to delete.
   */
  async discard(id: string): Promise<AgentRun> {
    return this.#conclude(id, { pending: true }, async (row, root) => {
      await removeWorktree(root, row.worktree!);
      // A cloud run's branch may since be checked out here (Continue here).
      const kept =
        row.where === 'cloud' && (await isCheckedOut(root, row.branch!));
      if (!kept) await deleteBranch(root, row.branch!);
      this.#records.update(id, {
        ...settledStatus(row),
        review: 'discarded',
        worktree: null,
        workdir: null,
      });
      this.#records.note(
        id,
        row.where !== 'cloud'
          ? `Discarded the branch ${row.branch}.`
          : kept
            ? `Discarded the run’s copy. The branch ${row.branch} stays, since it is checked out in the folder, and on GitHub.`
            : `Discarded the copy of ${row.branch} on this computer. The branch is still on GitHub: delete it there if you no longer need it.`,
      );
    });
  }

  /**
   * Keeps one run of a pair: accepts its work, keeping its branch, then
   * discards the other's. Refused while either still works, so the user
   * never throws away work they have not seen.
   */
  async keep(id: string): Promise<AgentRun> {
    const row = this.#records.require(id);
    if (row.pairedWith === null)
      throw new RunError('This run was not started as a pair');
    const other = this.#records.exists(row.pairedWith)
      ? this.#records.require(row.pairedWith)
      : undefined;
    if (
      other &&
      (other.status === 'queued' ||
        this.#working(other.id) ||
        this.#settling.has(other.id))
    )
      throw new RunError('Wait until both runs stop working');
    const kept = await this.accept(id, false);
    // Only work still waiting for review: the other may already be settled,
    // or have stopped before it had a worktree.
    const left = other ? this.#records.require(other.id) : undefined;
    if (
      left?.review === 'pending' &&
      left.worktree !== null &&
      left.status !== 'queued' &&
      // Being discarded or kept from its own Changes tab meanwhile.
      !this.#settling.has(left.id)
    ) {
      try {
        await this.discard(left.id);
      } catch (error) {
        throw new RunError(
          `Kept this run, but the other run’s work could not be discarded: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return this.#records.get(kept.id);
  }

  /** Removing just the copy keeps the branch, without committing edits. */
  async removeCopy(
    id: string,
    permission: 'clean' | 'local' | 'agent' | 'merged',
  ): Promise<void> {
    if (this.#records.require(id).status === 'cloud')
      throw new RunError('Wait for the cloud run to finish first.');
    await this.#conclude(id, { pending: false }, async (row, root) => {
      const { state, pushed } = await copyState(row);
      if (permission === 'merged' && state !== 'merged' && state !== 'empty')
        return;
      if (
        (permission === 'agent' && !pushed) ||
        (permission !== 'local' && state === 'local')
      )
        throw new RunError(
          'This copy has unpushed work. Review it in Settings › Agents first.',
        );
      // Without explicit confirmation, let Git refuse even a last-second edit.
      if (state === 'local') await removeWorktree(root, row.worktree!);
      else await gitAs({}, root, 'worktree', 'remove', '--', row.worktree!);
      this.#records.update(id, {
        worktree: null,
        workdir: null,
        // A run whose work was never reviewed keeps its own answer.
        ...(row.review === 'pending' ? { review: 'accepted' as const } : {}),
      });
      this.#records.note(
        id,
        `Removed the working copy. Kept the branch ${row.branch}.`,
      );
    });
  }

  /**
   * Accepts or discards a run waiting for review, one at a time. Removing a
   * copy (`pending: false`) works for any run with a copy that is not busy.
   */
  async #conclude(
    id: string,
    { pending }: { pending: boolean },
    work: (row: RunRow, root: string) => Promise<void>,
  ): Promise<AgentRun> {
    const row = this.#records.require(id);
    if (row.branch === null)
      throw new RunError('Only queued runs have work to review');
    if (
      (pending && row.review !== 'pending') ||
      row.worktree === null ||
      row.status === 'queued' ||
      this.#working(id)
    )
      throw new RunError('This run has no work waiting for review');
    if (this.#settling.has(id))
      throw new RunError('This run is already being handled');
    this.#settling.add(id);
    try {
      await gitWork(async () => {
        const root = await copyRoot(row, this.#worktrees);
        // A reply may have sent it back meanwhile.
        const now = this.#records.require(id);
        if ((pending && now.review !== 'pending') || now.status === 'queued')
          throw new RunError('This run has no work waiting for review');
        await work(now, root);
      });
    } finally {
      this.#settling.delete(id);
    }
    // A scheduled check that found no merge changed nothing.
    if (this.#records.require(id).worktree !== null)
      return this.#records.get(id);
    return this.#records.announce(id);
  }
}
