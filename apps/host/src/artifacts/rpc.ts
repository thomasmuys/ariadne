import type { HostEvent, RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import type { RpcHandlers } from '../rpc.ts';
import type { ArtifactChange, ArtifactStore } from './store.ts';

type ArtifactMethod = Extract<RpcMethodName, `artifacts.${string}`>;

/**
 * Artifacts: small HTML pages the chat and agents make. Agents get tools to
 * make and embed them; the app reads them to show in a sandbox.
 */
export function artifactFeature({
  workspace: { artifacts },
  clients,
}: HostContext): HostFeature<ArtifactMethod> {
  artifacts.onChange((change) => clients.broadcast(artifactEvent(change)));
  return { handlers: artifactHandlers(artifacts), agentTools: { artifacts } };
}

/** The `artifacts.*` RPC methods: thin adapters over `ArtifactStore`. */
function artifactHandlers<C>(
  artifacts: ArtifactStore,
): Pick<RpcHandlers<C>, ArtifactMethod> {
  return {
    'artifacts.list': () => artifacts.list(),
    'artifacts.get': ({ id }) => artifacts.get(id),
    'artifacts.setNetwork': ({ id, network }) =>
      artifacts.setNetwork(id, network),
    'artifacts.rename': ({ id, title }) => artifacts.rename(id, title),
    'artifacts.delete': ({ id }) => ({ deleted: artifacts.delete(id) }),
  };
}

/**
 * The event clients hear about a change. Every client hears every change,
 * the one that made it too: its other windows share its connection.
 */
function artifactEvent(change: ArtifactChange): HostEvent {
  return change.kind === 'changed'
    ? {
        type: 'event',
        event: 'artifacts.changed',
        data: { artifact: change.artifact },
      }
    : { type: 'event', event: 'artifacts.deleted', data: { id: change.id } };
}
