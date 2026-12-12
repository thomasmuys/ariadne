import type { SharedFolderState } from '@ariadne/contracts';
import type { SharedList } from './shared-list.ts';
import type { SharedFilesUi } from './shared-ui.ts';

/**
 * A stand-in for a window's shared folders in tests: `tell` plays the host
 * telling of a change; `calls` lists each action asked for, as
 * `make:<project>`, `open:<project>`, `choose:<project>`, `stop:<project>`
 * or `search:<project>:<on>`.
 */
export function fakeShared(): SharedFilesUi & {
  tell(state: SharedFolderState): void;
  calls: string[];
} {
  const known = new Map<string, SharedFolderState>();
  const listeners = new Set<(state: SharedFolderState) => void>();
  const calls: string[] = [];
  const tell = (state: SharedFolderState) => {
    known.set(state.projectId, state);
    for (const listener of listeners) listener(state);
  };
  const call = (name: string) => (projectId: string) => {
    calls.push(`${name}:${projectId}`);
    return Promise.resolve();
  };
  return {
    tell,
    calls,
    follower: {
      get: (projectId) => known.get(projectId),
      load: () => Promise.resolve(),
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      make: () => Promise.reject(new Error('Not in tests')),
      set: () => Promise.reject(new Error('Not in tests')),
      setSearch: (projectId, on) => {
        calls.push(`search:${projectId}:${on}`);
        const state = known.get(projectId);
        if (state && state.state !== 'none')
          tell({ ...state, searchInside: on });
        return Promise.resolve(
          known.get(projectId) ?? { projectId, state: 'none' },
        );
      },
    },
    open: call('open'),
    make: call('make'),
    choose: call('choose'),
    stop: call('stop'),
  };
}

/** A stand-in for the home's Shared files list; `calls` lists what was asked of it. */
export function fakeSharedList(): SharedList & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    element: document.createElement('section'),
    show: (project) => calls.push(`show:${project.id}`),
    hide: () => calls.push('hide'),
    open: () => calls.push('open'),
    refresh: () => {
      calls.push('refresh');
      return Promise.resolve();
    },
  };
}
