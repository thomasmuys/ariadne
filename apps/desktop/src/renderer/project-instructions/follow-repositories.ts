import type { ProjectRepositoryInstructions } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { followHost, type FollowHostApi } from '../follow-host.ts';
import { latestAnswerPer } from '../latest-answer.ts';

/**
 * Each project's repositories and their own instruction files, as the host
 * last told this window: whether chats follow each, asked once. Project
 * home asks, and Settings › Projects changes it; the host tells every
 * window when it changes.
 */
export interface RepositoryFollower {
  /** As last heard, or undefined until the host answered for it. */
  get(projectId: string): ProjectRepositoryInstructions | undefined;
  /** Asks the host for the project's repositories, reading their files afresh. */
  load(projectId: string): Promise<void>;
  /** Called with each change heard. Returns an unsubscribe. */
  onChange(
    listener: (state: ProjectRepositoryInstructions) => void,
  ): () => void;
  /**
   * Sets whether chats in the project follow the repository at `root`;
   * null forgets the answer, so project home asks again.
   */
  follow(
    projectId: string,
    root: string,
    follow: boolean | null,
  ): Promise<void>;
}

export function followRepositories(
  api: FollowHostApi & Pick<AriadneBridge, 'call'>,
  onError: (error: unknown) => void,
): RepositoryFollower {
  const known = new Map<string, ProjectRepositoryInstructions>();
  const listeners = new Set<(state: ProjectRepositoryInstructions) => void>();
  const loads = latestAnswerPer<string>();

  function take(state: ProjectRepositoryInstructions): void {
    known.set(state.projectId, state);
    for (const listener of listeners) listener(state);
  }

  async function load(projectId: string): Promise<void> {
    const asked = loads.ask(projectId);
    const state = await api.call('projects.repositoryInstructions', {
      projectId,
    });
    if (!asked.stale()) take(state);
  }

  api.onHostEvent((event) => {
    if (event.event !== 'projects.repositoryInstructions') return;
    // Newer than any answer still on its way.
    loads.drop(event.data.projectId);
    take(event.data);
  });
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
    async follow(projectId, root, follow) {
      // A load on its way answers with the old choice.
      loads.drop(projectId);
      take(
        await api.call('projects.followRepository', {
          projectId,
          root,
          follow,
        }),
      );
    },
  };
}
