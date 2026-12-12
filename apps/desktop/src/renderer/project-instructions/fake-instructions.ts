import type { ProjectInstructions } from '@ariadne/contracts';
import type { InstructionsUi } from './instructions-ui.ts';

/**
 * A stand-in for a window's instructions in tests: `tell` plays the host
 * telling of a change, and `opened` lists the projects whose page opened.
 */
export function fakeInstructions(): Pick<
  InstructionsUi,
  'follower' | 'open'
> & {
  tell(state: ProjectInstructions): void;
  loaded: string[];
  opened: string[];
} {
  const known = new Map<string, ProjectInstructions>();
  const listeners = new Set<(state: ProjectInstructions) => void>();
  const loaded: string[] = [];
  const opened: string[] = [];
  return {
    loaded,
    opened,
    tell(state) {
      known.set(state.projectId, state);
      for (const listener of listeners) listener(state);
    },
    follower: {
      get: (projectId) => known.get(projectId),
      load: (projectId) => {
        loaded.push(projectId);
        return Promise.resolve();
      },
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      open: () => Promise.reject(new Error('Not in tests')),
    },
    open(projectId) {
      opened.push(projectId);
      return Promise.resolve();
    },
  };
}
