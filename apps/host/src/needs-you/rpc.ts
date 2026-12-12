import {
  isSnoozed,
  MAX_ATTENTION_RUNS,
  type AgentRun,
  type RpcMethodName,
} from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import type { AgentRuns } from '../runs/runs.ts';
import { NeedsYou } from './needs-you.ts';
import { RunSource } from './run-source.ts';

type NeedsYouMethod =
  Extract<RpcMethodName, `needsYou.${string}`> | 'runs.attention';

/**
 * Needs you: what waits on the user across all projects (epic #898), from
 * agent runs for now. Every window hears the new count when it changes.
 * It also answers `runs.attention`, so Home lists the runs Needs you does.
 */
export function needsYouFeature(
  { db, clients }: Pick<HostContext, 'db' | 'clients'>,
  agentRuns: AgentRuns,
  { now }: { now?: () => Date } = {},
): HostFeature<NeedsYouMethod> & {
  agentTools: { needsYou: NeedsYou['waiting'] };
} {
  const clock = now ?? (() => new Date());
  const needsYou = new NeedsYou({
    db,
    sources: [new RunSource(agentRuns, clock)],
    now: clock,
  });
  needsYou.onChange((counts) =>
    clients.broadcast({
      type: 'event',
      event: 'needsYou.changed',
      data: counts,
    }),
  );
  return {
    agentTools: { needsYou: (projectId) => needsYou.waiting(projectId) },
    handlers: {
      'needsYou.list': ({ order }) => needsYou.list(order),
      'needsYou.count': () => needsYou.counts(),
      'needsYou.answer': ({ key, answer }) => ({
        answered: needsYou.answer(key, answer),
      }),
      'needsYou.markRead': (params) => ({
        changed: needsYou.markRead(params, params.read),
      }),
      'needsYou.done': ({ keys }) => {
        const done = needsYou.done(keys);
        return { done: done.length, keys: done };
      },
      'needsYou.undone': ({ keys }) => ({ undone: needsYou.undone(keys) }),
      'needsYou.history': ({ before, limit }) =>
        needsYou.history(before, limit),
      'runs.attention': ({ since }) =>
        attention(needsYou, agentRuns, since, clock()),
    },
    close: () => {
      needsYou.close();
      return Promise.resolve();
    },
  };
}

/**
 * The runs that need a look: the runs of what waits in Needs you (not
 * snoozed), most urgent first, then those that ended after `since`.
 */
function attention(
  needsYou: NeedsYou,
  agentRuns: Pick<AgentRuns, 'get' | 'endedSince'>,
  since: string,
  now: Date,
): AgentRun[] {
  const ids = new Set<string>();
  for (const item of needsYou.list().items)
    if (item.runId !== null && !isSnoozed(item, now)) ids.add(item.runId);
  const waiting = [...ids]
    .slice(0, MAX_ATTENTION_RUNS)
    .map((id) => agentRuns.get(id));
  const ended = agentRuns
    .endedSince(since, MAX_ATTENTION_RUNS)
    .filter((run) => !ids.has(run.id));
  return [...waiting, ...ended].slice(0, MAX_ATTENTION_RUNS);
}
