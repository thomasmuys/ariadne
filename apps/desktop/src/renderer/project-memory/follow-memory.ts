import type { Page, ProjectMemory } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { FollowHostApi } from '../follow-host.ts';
import {
  followPerProject,
  type PerProjectFollower,
} from '../follow-per-project.ts';

/**
 * Each project's memory as the host last told this window: its Memory
 * page, how much is on it, and whether the project uses the user's own
 * Memory page. The Workspace tile, Settings and Ctrl+K read it.
 */
export interface MemoryFollower extends Omit<
  PerProjectFollower<ProjectMemory>,
  'take'
> {
  /** The project's Memory page, made first if it has none. */
  open(projectId: string): Promise<Page>;
  /** Switches **Use my Memory in this project**. */
  usePersonal(projectId: string, use: boolean): Promise<ProjectMemory>;
  /**
   * Adds `text` to the project's Memory page. Settles with the page and
   * the update that takes it out again.
   */
  remember(
    projectId: string,
    text: string,
  ): Promise<{ pageId: string; undo: string }>;
  /** The user sees the Memory page: agents' notes on it are no longer new. */
  seen(projectId: string): Promise<void>;
}

export function followMemory(
  api: FollowHostApi & Pick<AriadneBridge, 'call'>,
  onError: (error: unknown) => void,
): MemoryFollower {
  const follower = followPerProject(api, {
    read: (projectId) => api.call('projects.memory', { projectId }),
    heard: (event) =>
      event.event === 'projects.memory' ? event.data : undefined,
    onError,
  });
  return {
    get: follower.get,
    load: follower.load,
    onChange: follower.onChange,
    async open(projectId) {
      const page = await api.call('projects.openMemory', { projectId });
      // Its tile follows at once, before the host's event.
      if (follower.get(projectId)?.pageId !== page.id)
        await follower.load(projectId).catch(onError);
      return page;
    },
    async usePersonal(projectId, use) {
      const state = await api.call('projects.useMyMemory', { projectId, use });
      follower.take(state);
      return state;
    },
    async remember(projectId, text) {
      const { memory, pageId, undo } = await api.call('projects.remember', {
        projectId,
        text,
      });
      follower.take(memory);
      return { pageId, undo };
    },
    async seen(projectId) {
      follower.take(await api.call('projects.memorySeen', { projectId }));
    },
  };
}
