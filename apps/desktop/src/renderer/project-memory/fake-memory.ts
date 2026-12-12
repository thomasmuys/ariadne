import type { ProjectMemory } from '@ariadne/contracts';
import type { MemoryUi } from './memory-ui.ts';

/**
 * A stand-in for a window's project memory in tests: `tell` plays the host
 * telling of a change, `switched` lists each **Use my Memory in this
 * project** saved, `opened` the projects whose page opened, `tidied`
 * those Tidy memory ran for and `seen` those whose notes were seen.
 */
export function fakeMemory(): Pick<MemoryUi, 'follower' | 'open' | 'tidy'> & {
  tell(state: ProjectMemory): void;
  switched: { projectId: string; use: boolean }[];
  opened: string[];
  remembered: { projectId: string; text: string }[];
  tidied: string[];
  seen: string[];
} {
  const known = new Map<string, ProjectMemory>();
  const listeners = new Set<(state: ProjectMemory) => void>();
  const switched: { projectId: string; use: boolean }[] = [];
  const opened: string[] = [];
  const remembered: { projectId: string; text: string }[] = [];
  const tidied: string[] = [];
  const seen: string[] = [];
  const tell = (state: ProjectMemory) => {
    known.set(state.projectId, state);
    for (const listener of listeners) listener(state);
  };
  return {
    tell,
    switched,
    opened,
    remembered,
    tidied,
    seen,
    follower: {
      get: (projectId) => known.get(projectId),
      load: () => Promise.resolve(),
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      open: () => Promise.reject(new Error('Not in tests')),
      usePersonal(projectId, use) {
        switched.push({ projectId, use });
        const state = { ...known.get(projectId)!, usePersonal: use };
        tell(state);
        return Promise.resolve(state);
      },
      remember(projectId, text) {
        remembered.push({ projectId, text });
        return Promise.resolve({ pageId: 'page', undo: '' });
      },
      seen(projectId) {
        seen.push(projectId);
        tell({ ...known.get(projectId)!, newNotes: 0 });
        return Promise.resolve();
      },
    },
    open(projectId) {
      opened.push(projectId);
      return Promise.resolve();
    },
    tidy(projectId) {
      tidied.push(projectId);
      return Promise.resolve();
    },
  };
}
