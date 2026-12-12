import type { HostEvent } from '@ariadne/contracts';
import { followHost, type FollowHostApi } from './follow-host.ts';
import { latestAnswerPer } from './latest-answer.ts';

/** Something the host keeps per project and tells every window about. */
export interface PerProjectFollower<T extends { projectId: string }> {
  /** As last heard, or undefined until the host answered for it. */
  get(projectId: string): T | undefined;
  /** Asks the host for project `projectId`'s. */
  load(projectId: string): Promise<void>;
  /** Called with each change heard. Returns an unsubscribe. */
  onChange(listener: (state: T) => void): () => void;
  /** Takes an answer the host gave to a call, before its event comes. */
  take(state: T): void;
}

/**
 * Follows what the host keeps per project (a project's instructions, its
 * memory): `read` asks for one project's, `heard` picks its event out of
 * the host's. Projects asked about are asked again on each reconnect.
 */
export function followPerProject<T extends { projectId: string }>(
  api: FollowHostApi,
  {
    read,
    heard,
    onError,
  }: {
    read: (projectId: string) => Promise<T>;
    heard: (event: HostEvent) => T | undefined;
    onError: (error: unknown) => void;
  },
): PerProjectFollower<T> {
  const known = new Map<string, T>();
  const listeners = new Set<(state: T) => void>();
  const loads = latestAnswerPer<string>();

  function take(state: T): void {
    known.set(state.projectId, state);
    for (const listener of listeners) listener(state);
  }

  async function load(projectId: string): Promise<void> {
    const asked = loads.ask(projectId);
    const state = await read(projectId);
    if (!asked.stale()) take(state);
  }

  api.onHostEvent((event) => {
    const state = heard(event);
    if (!state) return;
    // Newer than any answer still on its way.
    loads.drop(state.projectId);
    take(state);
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
    take(state) {
      loads.drop(state.projectId);
      take(state);
    },
  };
}
