import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { PromptStore } from './prompts/store.ts';

type PromptMethod = Extract<RpcMethodName, `prompts.${string}`>;

/**
 * Saved prompts, offered in New run and the schedule form. Every client
 * hears of a change through `prompts.changed`, the one that made it too, so
 * each window's list has one way to stay current.
 */
export function promptFeature(
  { db, clients }: Pick<HostContext, 'db' | 'clients'>,
  { now = () => new Date() }: { now?: () => Date } = {},
): HostFeature<PromptMethod> {
  const store = new PromptStore({ db, now });
  /** Runs a change, then tells every client. */
  const change = <T>(make: () => T): T => {
    const result = make();
    clients.broadcast({ type: 'event', event: 'prompts.changed', data: {} });
    return result;
  };
  return {
    handlers: {
      'prompts.list': () => store.list(),
      'prompts.create': (input) => change(() => store.create(input)),
      'prompts.rename': ({ id, name }) => change(() => store.rename(id, name)),
      'prompts.delete': ({ id }) =>
        change(() => {
          store.delete(id);
          return null;
        }),
    },
  };
}
