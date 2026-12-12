import type { SharedFolderState } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { FollowHostApi } from '../follow-host.ts';
import {
  followPerProject,
  type PerProjectFollower,
} from '../follow-per-project.ts';

/**
 * Each project's shared folder as the host last told this window: where it
 * is, whether it is there and how many files it holds. The Workspace tile,
 * Settings and Ctrl+K read it.
 */
export interface SharedFolderFollower extends Omit<
  PerProjectFollower<SharedFolderState>,
  'take'
> {
  /** **Make a shared folder**, or **Make it again** where it was. */
  make(projectId: string): Promise<SharedFolderState>;
  /** Shares `path`, or none (`null`): **Choose a folder…**, **Stop sharing**. */
  set(projectId: string, path: string | null): Promise<SharedFolderState>;
  /** **Search inside shared files**. */
  setSearch(projectId: string, on: boolean): Promise<SharedFolderState>;
}

export function followSharedFolder(
  api: FollowHostApi & Pick<AriadneBridge, 'call'>,
  onError: (error: unknown) => void,
): SharedFolderFollower {
  const follower = followPerProject(api, {
    read: (projectId) => api.call('projects.sharedFolder', { projectId }),
    heard: (event) =>
      event.event === 'projects.sharedFolder' ? event.data : undefined,
    onError,
  });
  return {
    get: follower.get,
    load: follower.load,
    onChange: follower.onChange,
    async make(projectId) {
      const state = await api.call('projects.makeSharedFolder', { projectId });
      follower.take(state);
      return state;
    },
    async set(projectId, path) {
      const state = await api.call('projects.setSharedFolder', {
        projectId,
        path,
      });
      follower.take(state);
      return state;
    },
    async setSearch(projectId, on) {
      const state = await api.call('sharedFiles.setSearch', { projectId, on });
      follower.take(state);
      return state;
    },
  };
}
