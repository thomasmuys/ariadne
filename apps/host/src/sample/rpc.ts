import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { SampleService } from './sample.ts';

/**
 * Sample content to try a new workspace with. Its changes carry no origin,
 * so every client hears about the pages, tasks and project, the one that
 * asked included.
 */
export function sampleFeature({
  db,
  workspace,
}: HostContext): HostFeature<Extract<RpcMethodName, `sample.${string}`>> {
  const sample = new SampleService(db, workspace);
  return {
    handlers: {
      'sample.get': () => sample.get(),
      'sample.add': ({ today, dailyNote }) => sample.add(today, dailyNote),
      'sample.remove': () => ({ removed: sample.remove() }),
    },
  };
}
