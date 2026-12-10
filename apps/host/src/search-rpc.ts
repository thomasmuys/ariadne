import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from './host-feature.ts';

type SearchMethod = Extract<RpcMethodName, `search.${string}`>;

/** Search by meaning, when the host has a model. */
export function searchFeature({
  workspace: { semantic },
}: HostContext): HostFeature<SearchMethod> {
  return {
    handlers: {
      'search.meaning': async ({ query, limit }) =>
        semantic
          ? { hits: await semantic.search(query, limit), state: semantic.state }
          : { hits: [], state: 'off' as const },
    },
  };
}
