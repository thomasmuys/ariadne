import {
  toReview,
  type AgentRun,
  type RpcMethodName,
} from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { placeLines } from './comments/quote.ts';
import { reviewMessage } from './comments/review-message.ts';
import { RunCommentStore } from './comments/store.ts';
import { RunError } from './run-error.ts';
import type { AgentRuns } from './runs.ts';

type RunCommentMethod = Extract<RpcMethodName, `runComments.${string}`>;

/** What comments need of the runs: the run, its changes and a reply. */
export type CommentedRuns = Pick<AgentRuns, 'get' | 'review' | 'reply'>;

/** Refuses comments on a run whose work does not wait for review. */
function requireToReview(run: AgentRun): void {
  if (!toReview(run))
    throw new RunError(
      'Comments go on a run’s changes while it waits for your review.',
    );
}

/**
 * Review comments on lines of a run's changes, and sending them back to the
 * agent as one message. Every client hears of a change through
 * `runComments.changed`, the one that made it too, since its other windows
 * share its connection.
 */
export function runCommentFeature(
  { db, clients }: Pick<HostContext, 'db' | 'clients'>,
  runs: CommentedRuns,
  { now = () => new Date() }: { now?: () => Date } = {},
): HostFeature<RunCommentMethod> {
  const store = new RunCommentStore({ db, now });
  /** Runs whose review is on its way, so a second Send waits its turn. */
  const sending = new Set<string>();
  const changed = (runId: string) =>
    clients.broadcast({
      type: 'event',
      event: 'runComments.changed',
      data: { runId },
    });

  /** Comments change only while their review is not on its way. */
  function requireNotSending(runId: string): void {
    if (sending.has(runId)) throw new RunError('This review is being sent.');
  }

  async function send(id: string, note: string): Promise<AgentRun> {
    requireToReview(runs.get(id));
    requireNotSending(id);
    sending.add(id);
    try {
      const drafts = store.drafts(id);
      if (drafts.length === 0 && !note.trim())
        throw new RunError('Add a comment or a note to send.');
      const run = await runs.reply(id, reviewMessage(drafts, note));
      store.markSent(drafts.map((draft) => draft.id));
      if (drafts.length > 0) changed(id);
      return run;
    } finally {
      sending.delete(id);
    }
  }

  return {
    handlers: {
      'runComments.list': ({ id }) => {
        runs.get(id);
        return store.list(id);
      },
      'runComments.add': async ({ runId, path, from, to, text }) => {
        requireToReview(runs.get(runId));
        requireNotSending(runId);
        const { diff } = await runs.review(runId);
        const placed = placeLines(diff, { path, from, to });
        // The diff took a moment: the review may have gone meanwhile.
        requireToReview(runs.get(runId));
        requireNotSending(runId);
        const comment = store.add({ runId, path, ...placed, text });
        changed(runId);
        return comment;
      },
      'runComments.edit': ({ id, text }) => {
        requireNotSending(store.require(id).runId);
        const comment = store.edit(id, text);
        changed(comment.runId);
        return comment;
      },
      'runComments.delete': ({ id }) => {
        requireNotSending(store.require(id).runId);
        const comment = store.delete(id);
        changed(comment.runId);
        return comment;
      },
      'runComments.send': ({ id, note }) => send(id, note),
    },
  };
}
