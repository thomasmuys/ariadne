import type { RepositoryClone } from '@ariadne/contracts';
import type { CloneUi } from './clone-ui.ts';

/**
 * A stand-in for a window's clones in tests: `tell` plays the host telling
 * the list; `calls` lists each action asked for, as `open:<project>`,
 * `fix:<clone>`, `cancel:<clone>` or `dismiss:<clone>`.
 */
export function fakeClones(): CloneUi & {
  tell(clones: RepositoryClone[]): void;
  calls: string[];
} {
  let clones: readonly RepositoryClone[] = [];
  const listeners = new Set<(clones: readonly RepositoryClone[]) => void>();
  const calls: string[] = [];
  const tell = (list: RepositoryClone[]) => {
    clones = list;
    for (const listener of listeners) listener(list);
  };
  return {
    tell,
    calls,
    follower: {
      list: () => clones,
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      start: () => Promise.reject(new Error('Not in tests')),
      cancel: (id) => {
        calls.push(`cancel:${id}`);
        return Promise.resolve();
      },
      dismiss: (id) => {
        calls.push(`dismiss:${id}`);
        tell(clones.filter((clone) => clone.id !== id));
        return Promise.resolve();
      },
    },
    open: (project) => calls.push(`open:${project.id}`),
    fix: (_project, clone) => calls.push(`fix:${clone.id}`),
  };
}
