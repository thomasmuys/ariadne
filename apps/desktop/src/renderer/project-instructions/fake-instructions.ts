import type {
  ProjectInstructions,
  ProjectRepositoryInstructions,
} from '@ariadne/contracts';
import type { InstructionsUi } from './instructions-ui.ts';

/**
 * A stand-in for a window's instructions in tests: `tell` plays the host
 * telling of a change, `opened` lists the projects whose page opened,
 * `tellRepositories` plays the host telling of a project's repositories,
 * and `followed` lists each Follow and Don't follow pressed.
 */
export function fakeInstructions(): Pick<
  InstructionsUi,
  'follower' | 'repositories' | 'open'
> & {
  tell(state: ProjectInstructions): void;
  tellRepositories(state: ProjectRepositoryInstructions): void;
  loaded: string[];
  opened: string[];
  followed: { projectId: string; root: string; follow: boolean | null }[];
} {
  const known = new Map<string, ProjectInstructions>();
  const listeners = new Set<(state: ProjectInstructions) => void>();
  const repositories = new Map<string, ProjectRepositoryInstructions>();
  const repositoryListeners = new Set<
    (state: ProjectRepositoryInstructions) => void
  >();
  const loaded: string[] = [];
  const opened: string[] = [];
  const followed: {
    projectId: string;
    root: string;
    follow: boolean | null;
  }[] = [];
  const tellRepositories = (state: ProjectRepositoryInstructions) => {
    repositories.set(state.projectId, state);
    for (const listener of repositoryListeners) listener(state);
  };
  return {
    loaded,
    opened,
    followed,
    tell(state) {
      known.set(state.projectId, state);
      for (const listener of listeners) listener(state);
    },
    tellRepositories,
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
    repositories: {
      get: (projectId) => repositories.get(projectId),
      load: () => Promise.resolve(),
      onChange(listener) {
        repositoryListeners.add(listener);
        return () => repositoryListeners.delete(listener);
      },
      follow(projectId, root, follow) {
        followed.push({ projectId, root, follow });
        const state = repositories.get(projectId);
        if (state)
          tellRepositories({
            ...state,
            repositories: state.repositories.map((each) =>
              each.root === root
                ? {
                    ...each,
                    follow: follow === null ? 'ask' : follow ? 'yes' : 'no',
                  }
                : each,
            ),
          });
        return Promise.resolve();
      },
    },
    open(projectId) {
      opened.push(projectId);
      return Promise.resolve();
    },
  };
}
