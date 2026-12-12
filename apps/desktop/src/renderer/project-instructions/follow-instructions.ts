import type { Page, ProjectInstructions } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { FollowHostApi } from '../follow-host.ts';
import {
  followPerProject,
  type PerProjectFollower,
} from '../follow-per-project.ts';

/**
 * Each project's instructions as the host last told this window: which page
 * they are on and how long they are. The Workspace tile, the page header's
 * counter and Ctrl+K read it; the host tells every window when they change.
 */
export interface InstructionsFollower extends Omit<
  PerProjectFollower<ProjectInstructions>,
  'take'
> {
  /** The project's Instructions page, made first if it has none. */
  open(projectId: string): Promise<Page>;
}

export function followInstructions(
  api: FollowHostApi & Pick<AriadneBridge, 'call'>,
  onError: (error: unknown) => void,
): InstructionsFollower {
  const follower = followPerProject(api, {
    read: (projectId) => api.call('projects.instructions', { projectId }),
    heard: (event) =>
      event.event === 'projects.instructions' ? event.data : undefined,
    onError,
  });
  return {
    get: follower.get,
    load: follower.load,
    onChange: follower.onChange,
    async open(projectId) {
      const page = await api.call('projects.openInstructions', { projectId });
      // Its tile and counter follow at once, before the host's event.
      if (follower.get(projectId)?.pageId !== page.id)
        await follower.load(projectId).catch(onError);
      return page;
    },
  };
}
