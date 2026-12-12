import type { RepositoryClone } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { followHost, type FollowHostApi } from '../follow-host.ts';
import { latestAnswer } from '../latest-answer.ts';

/**
 * The repositories being cloned, and those that ended since the host
 * started, as the host last told this window (#1199). Every window hears
 * each change, so the dialog and Settings › Projects in all of them follow
 * one clone's progress.
 */
export interface CloneFollower {
  /** Newest first. */
  list(): readonly RepositoryClone[];
  /** Called with the whole list on each change. Returns an unsubscribe. */
  onChange(listener: (clones: readonly RepositoryClone[]) => void): () => void;
  /** Starts a clone; settles once the host has it. */
  start(
    projectId: string,
    address: string,
    folder: string,
  ): Promise<RepositoryClone>;
  /** Stops a clone; settles once what it wrote is gone. */
  cancel(id: string): Promise<void>;
  /** Takes a clone that ended out of the list. */
  dismiss(id: string): Promise<void>;
}

export function followClones(
  api: FollowHostApi & Pick<AriadneBridge, 'call'>,
  onError: (error: unknown) => void,
): CloneFollower {
  let clones: readonly RepositoryClone[] = [];
  const listeners = new Set<(clones: readonly RepositoryClone[]) => void>();
  const loads = latestAnswer();

  function take(list: readonly RepositoryClone[]): void {
    clones = list;
    for (const listener of listeners) listener(list);
  }

  /** Puts one clone the host answered with in its place, or first. */
  function put(clone: RepositoryClone): void {
    const others = clones.filter((each) => each.id !== clone.id);
    take(
      clones.some((each) => each.id === clone.id)
        ? clones.map((each) => (each.id === clone.id ? clone : each))
        : [clone, ...others],
    );
  }

  api.onHostEvent((event) => {
    if (event.event !== 'repositories.clones') return;
    // Newer than any list still on its way.
    loads.drop();
    take(event.data);
  });
  followHost(api, {
    load: () => {
      const asked = loads.ask();
      api.call('repositories.clones', undefined).then((list) => {
        if (!asked.stale()) take(list);
      }, onError);
    },
    onError,
  });

  return {
    list: () => clones,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async start(projectId, address, folder) {
      loads.drop();
      const clone = await api.call('repositories.clone', {
        projectId,
        address,
        folder,
      });
      // The event may have come first and told more since: keep the newest.
      if (!clones.some((each) => each.id === clone.id)) put(clone);
      return clone;
    },
    async cancel(id) {
      loads.drop();
      await api.call('repositories.cancelClone', { id });
    },
    async dismiss(id) {
      loads.drop();
      await api.call('repositories.dismissClone', { id });
      take(clones.filter((each) => each.id !== id));
    },
  };
}
