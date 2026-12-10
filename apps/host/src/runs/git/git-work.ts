import { GitError, repositoryOf } from '../../git.ts';
import { RunError } from '../run-error.ts';

/** Runs Git work, turning its failures into words for the user. */
export async function gitWork<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof GitError) throw new RunError(error.message);
    throw error;
  }
}

/** The Git repository a folder is in, if any. */
export function repositoryFor(folder: string): ReturnType<typeof repositoryOf> {
  return gitWork(() => repositoryOf(folder));
}
