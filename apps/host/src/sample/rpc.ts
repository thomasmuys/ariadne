import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { SampleService } from './sample.ts';

/**
 * Sample content to try a new workspace with. Its changes carry no origin,
 * so every client hears about the pages, tasks and project, and about
 * `sample.changed`, the one that asked included.
 */
export function sampleFeature({
  db,
  workspace,
  clients,
}: HostContext): HostFeature<Extract<RpcMethodName, `sample.${string}`>> {
  const sample = new SampleService(db, workspace);
  const changed = () =>
    clients.broadcast({ type: 'event', event: 'sample.changed', data: {} });
  return {
    handlers: {
      'sample.get': () => sample.get(),
      'sample.add': ({ today, dailyNote }) => {
        const added = sample.add(today, dailyNote);
        changed();
        return added;
      },
      'sample.remove': () => {
        const removed = sample.remove();
        if (removed) changed();
        return { removed };
      },
    },
  };
}
