import type { RpcMethodName } from '@ariadne/contracts';
import type { RpcHandlers } from '../rpc.ts';
import type { AgentRuns } from './runs.ts';

/** `runs.watch` keeps state on the connection, so the server answers it. */
type RunMethod = Exclude<
  Extract<RpcMethodName, `runs.${string}`>,
  'runs.watch'
>;

/** The `runs.*` RPC methods: thin adapters over agent runs. */
export function runHandlers<C>(
  agentRuns: AgentRuns,
): Pick<RpcHandlers<C>, RunMethod> {
  return {
    'runs.list': (filter) => agentRuns.list(filter),
    'runs.get': ({ id, after }) => agentRuns.read(id, after),
    'runs.models': async ({ harness }) => ({
      models: await agentRuns.models(harness),
    }),
    'runs.start': (params) => agentRuns.start(params),
    'runs.reply': ({ id, text }) => agentRuns.reply(id, text),
    'runs.stop': ({ id }) => agentRuns.stop(id),
    'runs.review': ({ id }) => agentRuns.review(id),
    'runs.accept': ({ id, pullRequest }) => agentRuns.accept(id, pullRequest),
    'runs.discard': ({ id }) => agentRuns.discard(id),
    'runs.queueLimit': () => ({ limit: agentRuns.queueLimit() }),
    'runs.setQueueLimit': ({ limit }) => ({
      limit: agentRuns.setQueueLimit(limit),
    }),
    'runs.answer': ({ id, requestId, allow, message }) => ({
      answered: agentRuns.answer(id, requestId, allow, message),
    }),
  };
}
