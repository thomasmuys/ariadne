import { isArchived, type SharedFolderState } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { RpcError } from '../rpc.ts';

/**
 * A project's shared folder (#1181): made, chosen, found again or stopped
 * from Settings and the Workspace strip. Every window hears each change,
 * so the tile and Settings follow.
 */
export function projectSharedFolderFeature({
  workspace: { projects, sharedFolders },
  clients,
}: Pick<HostContext, 'workspace' | 'clients'>): HostFeature<
  | 'projects.sharedFolder'
  | 'projects.makeSharedFolder'
  | 'projects.setSharedFolder'
> {
  const tell = (data: SharedFolderState): SharedFolderState => {
    clients.broadcast({ type: 'event', event: 'projects.sharedFolder', data });
    return data;
  };

  /** Refuses a change to an archived project, as its pages' own do. */
  const inUse = (projectId: string) => {
    if (isArchived(projects.get(projectId)))
      throw new RpcError('bad_request', 'Restore the project first');
  };

  return {
    handlers: {
      'projects.sharedFolder': ({ projectId, count }) =>
        sharedFolders.state(projectId, count),
      'projects.makeSharedFolder': async ({ projectId }) => {
        inUse(projectId);
        return tell(await sharedFolders.make(projectId));
      },
      'projects.setSharedFolder': async ({ projectId, path }) => {
        inUse(projectId);
        return tell(await sharedFolders.set(projectId, path));
      },
    },
  };
}
