import { type AgentRun, isRunLive } from './runs.ts';

/**
 * Which runs need the user: the rule Home, the runs view and the host's
 * `runs.attention` query share, so they always agree.
 */

/** Whether a run's work waits for the user's review. */
export function toReview(run: Pick<AgentRun, 'status' | 'review'>): boolean {
  return (
    run.review === 'pending' &&
    run.status !== 'queued' &&
    !isRunLive(run.status)
  );
}

/** Whether a run waits on the user: a question to answer or work to review. */
export function needsUser(run: AgentRun): boolean {
  return run.status === 'waiting' || toReview(run);
}

/**
 * The runs that need a look: those that wait on the user, oldest ask first,
 * then those that stopped working after `since` (an ISO time), latest first.
 * Ties go by id, as the host's query orders them.
 */
export function attentionRuns(
  runs: readonly AgentRun[],
  since: string,
): AgentRun[] {
  const waiting = runs
    .filter(needsUser)
    .sort(
      (a, b) =>
        a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id),
    );
  const ended = runs
    .filter(
      (run) =>
        !needsUser(run) &&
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
