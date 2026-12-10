import { type AgentRun, isRunLive } from '@ariadne/contracts';
import { toReview } from './state/run-text.ts';

/** Whether a run waits on the user: a question to answer or work to review. */
export function needsUser(run: AgentRun): boolean {
  return run.status === 'waiting' || toReview(run);
}

/**
 * The runs Home lists: those that wait on the user, oldest ask first, then
 * those that stopped working after `since` (an ISO time), latest first.
 */
export function attentionRuns(
  runs: readonly AgentRun[],
  since: string,
): AgentRun[] {
  const waiting = runs
    .filter(needsUser)
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const ended = runs
    .filter(
      (run) =>
        !needsUser(run) &&
        !isRunLive(run.status) &&
        run.endedAt !== null &&
        run.endedAt > since,
    )
    .sort((a, b) => b.endedAt!.localeCompare(a.endedAt!));
  return [...waiting, ...ended];
}
