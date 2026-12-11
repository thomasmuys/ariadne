import { z } from 'zod';
import { ConnectionId } from './connection-ids.ts';
import { ProjectId } from './projects.ts';
import { toReview } from './run-attention.ts';
import { RunId, RunReview, RunStatus, type AgentRun } from './runs.ts';
import { inSpan, SearchSpan } from './search-scope.ts';

/**
 * Finding runs once there are many: by project, agent, state, when they
 * started and words in their prompts and messages. The runs view, the
 * search palette and agents' `find_runs` tool share these rules, so they
 * always agree.
 */

/**
 * Where a run stands, in the few words the runs list filters by:
 * - `working`: the agent is at work, here or in the cloud.
 * - `waiting`: it asked for permission and waits for an answer.
 * - `review`: a queued run's changes wait for the user's look.
 * - `queued`: it waits in the queue for its turn.
 * - `done`: it finished, or the user stopped it.
 * - `failed`: it stopped on an error, or when the host stopped.
 */
export const RunState = z.enum([
  'working',
  'waiting',
  'review',
  'queued',
  'done',
  'failed',
]);
export type RunState = z.infer<typeof RunState>;

/** The state a run is in, as the list's State filter reads it. */
export function runState(run: Pick<AgentRun, 'status' | 'review'>): RunState {
  if (toReview(run)) return 'review';
  switch (run.status) {
    case 'queued':
      return 'queued';
    case 'waiting':
      return 'waiting';
    case 'running':
    case 'cloud':
      return 'working';
    case 'failed':
    case 'interrupted':
      return 'failed';
    case 'done':
    case 'stopped':
      return 'done';
  }
}

/**
 * What a list of runs keeps to; a field left out keeps nothing back.
 * `projectId` null keeps to runs of no project. `after` and `before` keep
 * to when runs started.
 */
export const RunFilter = SearchSpan.extend({
  projectId: ProjectId.nullable().optional(),
  connection: ConnectionId.optional(),
  state: RunState.optional(),
});
export type RunFilter = z.infer<typeof RunFilter>;

/** Whether `run` passes `filter`; words are matched apart, by the host. */
export function runPasses(
  run: Pick<
    AgentRun,
    'projectId' | 'connection' | 'status' | 'review' | 'createdAt'
  >,
  filter: RunFilter,
): boolean {
  if (filter.projectId !== undefined && run.projectId !== filter.projectId)
    return false;
  if (filter.connection !== undefined && run.connection !== filter.connection)
    return false;
  if (filter.state !== undefined && runState(run) !== filter.state)
    return false;
  return inSpan(run.createdAt, filter);
}

/** Most runs one `runs.search` returns: the whole list of a busy workspace. */
export const MAX_RUN_SEARCH_HITS = 2_000;

/** A run found by its words, as the palette and the list show it. */
export const RunSearchHit = z.object({
  id: RunId,
  title: z.string(),
  projectId: ProjectId.nullable(),
  connection: ConnectionId,
  status: RunStatus,
  review: RunReview.nullable(),
  createdAt: z.iso.datetime(),
  /**
   * Where the words matched, with each match between MATCH_START and
   * MATCH_END; plain text. Empty when nothing was typed, and for hits past
   * the first few, which the list shows without one.
   */
  snippet: z.string(),
});
export type RunSearchHit = z.infer<typeof RunSearchHit>;

export const RunSearchMethods = {
  /**
   * Runs whose title, prompts, replies and the agent's messages hold every
   * word of `query`, at the start of a word, newest first; with no words,
   * the newest runs. The filter keeps to a project, an agent, a state and
   * when they started. Without a project, runs of archived projects are
   * left out.
   */
  'runs.search': {
    params: RunFilter.extend({
      query: z.string().max(500),
      limit: z.number().int().min(1).max(MAX_RUN_SEARCH_HITS).default(5),
    }),
    result: z.array(RunSearchHit),
  },
} as const;
