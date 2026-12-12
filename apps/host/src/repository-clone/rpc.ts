import type { HostContext, HostFeature } from '../host-feature.ts';
import { gitAsEnv, gitAsOf, gitHubFolder } from '../identities/git-as.ts';
import { RepositoryCloner, type CloneDeps } from './cloner.ts';

/**
 * Cloning a repository into a project (#1199), from Settings › Projects
 * and Ctrl+K. Every window hears the list of clones as it changes, so the
 * dialog and the Folders group in each follow the same progress. An update
 * waits for a clone under way, as it waits for agent runs.
 */
export function repositoryCloneFeature(
  {
    workspace: { projects, identities },
    clients,
    tracker,
    dataFolder,
  }: HostContext,
  options: Pick<
    CloneDeps,
    'codeFolder' | 'extraProtocols' | 'progressEveryMs'
  > = {},
): HostFeature<
  | 'repositories.cloneTarget'
  | 'repositories.clone'
  | 'repositories.cancelClone'
  | 'repositories.dismissClone'
  | 'repositories.clones'
> {
  const cloner = new RepositoryCloner({
    ...options,
    projects,
    identities,
    gitEnvOf: (identityId) => {
      const identity = identities.resolve(identityId);
      const as = gitAsOf(
        identity,
        identity.id === identities.setup().defaultId,
      );
      return gitAsEnv(as, {
        inherited: process.env,
        gitHubFolder:
          dataFolder === undefined
            ? undefined
            : gitHubFolder(dataFolder, as.identityId),
      });
    },
    changed: (data) =>
      clients.broadcast({ type: 'event', event: 'repositories.clones', data }),
    begin: () => tracker.begin(),
  });
  return {
    handlers: {
      'repositories.cloneTarget': ({ projectId, name, parent }) =>
        cloner.target(projectId, name, parent),
      'repositories.clone': ({ projectId, address, folder }) =>
        cloner.start(projectId, address, folder),
      'repositories.cancelClone': ({ id }) => cloner.cancel(id),
      'repositories.dismissClone': ({ id }) => {
        cloner.dismiss(id);
        return { ok: true as const };
      },
      'repositories.clones': () => cloner.list(),
    },
    close: () => cloner.close(),
  };
}
