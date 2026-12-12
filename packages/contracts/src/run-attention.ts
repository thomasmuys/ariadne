import { compareNeedsYou, runNeedsYou } from './needs-you.ts';
import { type AgentRun, isRunLive } from './runs.ts';

/**
 * Which runs need the user: the rule Home, the runs view and the host's
 * `runs.attention` query share, so they always agree. A run needs the user
 * while it has an item in Needs you (`runNeedsYou`).
 */

/** Whether a run's work waits for the user's review. */
export function toReview(run: Pick<AgentRun, 'status' | 'review'>): boolean {
  return (
    run.review === 'pending' &&
    run.status !== 'queued' &&
    !isRunLive(run.status)
  );
}

/**
 * Whether a run waits on the user: a question to answer, work to review, or
 * a recent failure.
 */
export function needsUser(run: AgentRun, now = new Date()): boolean {
  return runNeedsYou(run, now).length > 0;
}

/**
 * The runs that need a look: those that wait on the user, in Needs you's
 * order of their most urgent item, then those that stopped working after
 * `since` (an ISO time), latest first. Ties go by id, as the host orders
 * them.
 */
export function attentionRuns(
  runs: readonly AgentRun[],
  since: string,
  now = new Date(),
): AgentRun[] {
  const waiting = runs
    .map((run) => ({
      run,
      first: runNeedsYou(run, now).sort(compareNeedsYou)[0],
    }))
    .filter((entry) => entry.first !== undefined)
    .sort((a, b) => compareNeedsYou(a.first!, b.first!))
    .map((entry) => entry.run);
  const shown = new Set(waiting.map((run) => run.id));
  const ended = runs
    .filter(
      (run) =>
        !shown.has(run.id) &&
        !isRunLive(run.status) &&
        run.endedAt !== null &&
        run.endedAt > since,
    )
    .sort(
      (a, b) =>
        b.endedAt!.localeCompare(a.endedAt!) || b.id.localeCompare(a.id),
    );
  return [...waiting, ...ended];
}
