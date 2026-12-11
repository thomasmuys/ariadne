import type { IdentitySetup, RpcMethodName } from '@ariadne/contracts';
import { AddedConnections } from '../ai/added-connections.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { IdentityStore } from './store.ts';

type IdentityMethod = Extract<RpcMethodName, `identities.${string}`>;

/**
 * Identities: who Ariadne works as in each project. Told to every other
 * client when one changes; deleting one moves its projects to the default.
 */
export function identityFeature({
  db,
  workspace: { projects },
  clients,
  dataFolder,
}: HostContext): HostFeature<IdentityMethod> {
  const store = new IdentityStore({
    db,
    connections: new AddedConnections({ db, dataFolder }),
  });
  /** The identities as they are now, told to every client but `connection`. */
  const changed = (setup: IdentitySetup, connection: unknown) => {
    clients.broadcast(
      { type: 'event', event: 'identities.changed', data: setup },
      (other) => other !== connection,
    );
    return setup;
  };
  return {
    handlers: {
      'identities.list': () => store.setup(),
      'identities.add': ({ name, connections }, connection) =>
        changed(store.add(name, connections), connection),
      'identities.update': ({ id, ...fields }, connection) =>
        changed(store.update(id, fields), connection),
      'identities.setDefault': ({ id }, connection) =>
        changed(store.setDefault(id), connection),
      'identities.remove': ({ id }, connection) => {
        const setup = store.remove(id);
        // Every client hears of its projects' move, this one too: its
        // other windows share its connection.
        projects.clearIdentity(id);
        return changed(setup, connection);
      },
    },
  };
}
