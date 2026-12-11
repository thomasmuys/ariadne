import type { IdentitySetup, RpcMethodName } from '@ariadne/contracts';
import { AddedConnections } from '../ai/added-connections.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { GitHubSignIns } from './github-sign-in.ts';
import { IdentityStore } from './store.ts';
import { suggestIdentity } from './suggest.ts';

type IdentityMethod = Extract<RpcMethodName, `identities.${string}`>;

/**
 * Identities: who Ariadne works as in each project. Told to every other
 * client when one changes; deleting one moves its projects to the default
 * and forgets its GitHub sign-in.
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
  const gitHub = new GitHubSignIns({
    store,
    dataFolder,
    emit: (signIn) =>
      clients.broadcast({
        type: 'event',
        event: 'identities.gitHubSignIn',
        data: signIn,
      }),
    // Every client: the one that started the sign-in hears it this way too.
    changed: (setup) => changed(setup, undefined),
  });
  return {
    handlers: {
      'identities.list': () => store.setup(),
      'identities.add': ({ name, connections }, connection) =>
        changed(store.add(name, connections), connection),
      'identities.update': ({ id, ...fields }, connection) =>
        changed(store.update(id, fields), connection),
      'identities.setDefault': ({ id }, connection) =>
        changed(store.setDefault(id), connection),
      'identities.remove': async ({ id }, connection) => {
        const login = store.has(id) ? store.resolve(id).git.github : null;
        const setup = store.remove(id);
        // Every client hears of its projects' move, this one too: its
        // other windows share its connection.
        projects.clearIdentity(id);
        changed(setup, connection);
        await gitHub.forget(id, login).catch((error: unknown) => {
          console.error('[host] could not forget a GitHub sign-in', error);
        });
        return setup;
      },
      'identities.suggest': ({ projectId }) =>
        suggestIdentity(
          {
            db,
            identities: () => store.setup(),
            project: (id) => {
              const { identityId, folders } = projects.get(id);
              return { identityId, folders: folders.map(({ path }) => path) };
            },
          },
          projectId,
        ),
      'identities.gitHubSignIn': ({ id }) => gitHub.start(id),
      'identities.gitHubSignInStop': ({ id }) => {
        gitHub.stop(id);
        return null;
      },
      'identities.gitHubSignOut': async ({ id }) => {
        await gitHub.signOut(id);
        return null;
      },
    },
    close() {
      gitHub.close();
      return Promise.resolve();
    },
  };
}
