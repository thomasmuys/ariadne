import type { Page, ProjectInstructions } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { followHost, type FollowHostApi } from '../follow-host.ts';
import { latestAnswerPer } from '../latest-answer.ts';

/**
 * Each project's instructions as the host last told this window: which page
 * they are on and how long they are. The Workspace tile, the page header's
 * counter and Ctrl+K read it; the host tells every window when they change.
 */
export interface InstructionsFollower {
  /** As last heard, or undefined until the host answered for it. */
  get(projectId: string): ProjectInstructions | undefined;
  /** Asks the host for project `projectId`'s instructions. */
  load(projectId: string): Promise<void>;
  /** Called with each change heard. Returns an unsubscribe. */
  onChange(listener: (state: ProjectInstructions) => void): () => void;
  /** The project's Instructions page, made first if it has none. */
  open(projectId: string): Promise<Page>;
}

export function followInstructions(
  api: FollowHostApi & Pick<AriadneBridge, 'call'>,
  onError: (error: unknown) => void,
): InstructionsFollower {
  const known = new Map<string, ProjectInstructions>();
  const listeners = new Set<(state: ProjectInstructions) => void>();
  const loads = latestAnswerPer<string>();

  function take(state: ProjectInstructions): void {
    known.set(state.projectId, state);
    for (const listener of listeners) listener(state);
  }

  async function load(projectId: string): Promise<void> {
    const asked = loads.ask(projectId);
    const state = await api.call('projects.instructions', { projectId });
    if (!asked.stale()) take(state);
  }

  api.onHostEvent((event) => {
    if (event.event !== 'projects.instructions') return;
    // Newer than any answer still on its way.
    loads.drop(event.data.projectId);
    take(event.data);
  });
  // Changes made while away were not heard: ask again for each.
  followHost(api, {
    load: () => {
      for (const projectId of known.keys())
        load(projectId).catch(() => {
          // A project deleted meanwhile has none.
          known.delete(projectId);
        });
    },
    onError,
  });

  return {
    get: (projectId) => known.get(projectId),
    load,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async open(projectId) {
      const page = await api.call('projects.openInstructions', { projectId });
      // Its tile and counter follow at once, before the host's event.
      if (known.get(projectId)?.pageId !== page.id)
        await load(projectId).catch(onError);
      return page;
    },
  };
}
