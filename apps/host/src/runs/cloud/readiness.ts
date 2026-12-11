import type { CloudReadiness, Project } from '@ariadne/contracts';
import { githubRepositoryOf } from '../../code-links.ts';
import { checkGitHubAccount, type PushAs } from '../../github.ts';
import {
  GitError,
  gitAs,
  MISSING,
  originUrl,
  repositoryOf,
} from '../../git.ts';
import { RunError } from '../run-error.ts';

/**
 * Whether a folder can send a run to the cloud. A cloud session clones the
 * folder's repository from GitHub at the branch checked out, so the folder
 * must be in a Git repository whose `origin` is on GitHub, and only what
 * was pushed reaches the session.
 */

const NOT_GIT =
  'Cloud runs need a Git repository on GitHub; this folder is not in a Git repository.';
const NOT_GITHUB =
  'Cloud runs need the repository on GitHub; this one has no GitHub remote.';

/** Whether a run in `folder` can go to the cloud, and what it starts from. */
export async function cloudReadiness(folder: string): Promise<CloudReadiness> {
  let repository: Awaited<ReturnType<typeof repositoryOf>>;
  try {
    repository = await repositoryOf(folder);
  } catch (error) {
    if (error instanceof GitError && error.message === MISSING.git)
      return { state: 'unavailable', reason: MISSING.git };
    throw error;
  }
  if (!repository) return { state: 'unavailable', reason: NOT_GIT };
  const remote = await originUrl(repository.root);
  const github = remote ? githubRepositoryOf(remote) : undefined;
  if (!github) return { state: 'unavailable', reason: NOT_GITHUB };
  return {
    state: 'ready',
    repository: github,
    branch: repository.branch,
    unpushed:
      repository.branch === null
        ? null
        : await unpushedCount(repository.root, repository.branch),
  };
}

/**
 * Commits on `branch` that `origin` does not have, as far as Git last
 * heard; null when `origin` has no such branch.
 */
async function unpushedCount(
  root: string,
  branch: string,
): Promise<number | null> {
  const remote = `refs/remotes/origin/${branch}`;
  try {
    await gitAs({}, root, 'rev-parse', '--verify', '--quiet', remote);
  } catch {
    return null; // Never pushed, or the remote branch is gone.
  }
  const count = await gitAs({}, root, 'rev-list', '--count', `${remote}..HEAD`);
  const parsed = Number.parseInt(count.trim(), 10);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Pushes the folder's branch to `origin` as the project's identity, so a
 * cloud session starts from it, and says how the folder stands after.
 */
export async function pushForCloud(
  folder: string,
  push: PushAs,
): Promise<CloudReadiness> {
  const before = await cloudReadiness(folder);
  if (before.state !== 'ready') throw new RunError(before.reason);
  if (before.branch === null)
    throw new RunError(
      'The folder has no branch checked out (a detached HEAD), so there is nothing to push. Check out a branch first.',
    );
  const repository = await repositoryOf(folder);
  if (!repository) throw new RunError(NOT_GIT);
  try {
    await checkGitHubAccount(repository.root, push);
    await gitAs(
      push.overlay,
      repository.root,
      'push',
      '--set-upstream',
      'origin',
      `${before.branch}:${before.branch}`,
    );
  } catch (error) {
    if (error instanceof GitError)
      throw new RunError(`Could not push ${before.branch}: ${error.message}`);
    throw error;
  }
  return cloudReadiness(folder);
}

/**
 * Longest prompt a cloud run takes: it goes to Claude Code on its command
 * line, which Windows caps at 32,767 characters in all.
 */
export const MAX_CLOUD_PROMPT_CHARS = 20_000;

/** Why a project's run may not go to, or reply to, the cloud. */
export const CLOUD_NOT_ALLOWED =
  'This project does not send runs to the cloud. Allow it when you start a cloud run, or in Settings › Agents.';

/** The agents that can work in the cloud: in a claude.ai session, or on Codex Cloud. */
export const CLOUD_HARNESSES: ReadonlySet<string> = new Set([
  'claude',
  'codex',
]);

/** The commit and branch a cloud run starts from. */
export interface CloudBase {
  head: string;
  branch: string | null;
}

/**
 * Refuses a cloud run that can't start: an agent with no cloud, the
 * queue, a project that has not allowed cloud runs, a prompt too long or a
 * folder whose repository is not on GitHub. Says where the folder stands,
 * which the run's work is compared with once it comes back.
 */
export async function checkCloudStart(
  params: {
    prompt: string;
    harness?: string | undefined;
    queue?: boolean | undefined;
    alsoRun?: unknown;
  },
  project: Pick<Project, 'cloudRuns'>,
  folder: string,
): Promise<CloudBase> {
  if (!CLOUD_HARNESSES.has(params.harness ?? 'claude'))
    throw new RunError(
      'Only Claude Code and Codex runs can work in the cloud.',
    );
  if (params.queue || params.alsoRun)
    throw new RunError(
      'A cloud run starts at once: it does not go through the queue.',
    );
  if (!project.cloudRuns) throw new RunError(CLOUD_NOT_ALLOWED);
  if (params.prompt.length > MAX_CLOUD_PROMPT_CHARS)
    throw new RunError(
      `A cloud run’s prompt can be at most ${MAX_CLOUD_PROMPT_CHARS.toLocaleString('en')} characters.`,
    );
  const readiness = await cloudReadiness(folder);
  if (readiness.state !== 'ready') throw new RunError(readiness.reason);
  const repository = await repositoryOf(folder);
  if (!repository) throw new RunError(NOT_GIT);
  return { head: await startPoint(repository), branch: repository.branch };
}

/**
 * The commit a cloud session starts from, as far as Git last heard: GitHub's
 * copy of the branch, which may be ahead of or behind the folder's, else
 * the folder's own commit.
 */
async function startPoint(repository: {
  root: string;
  head: string;
  branch: string | null;
}): Promise<string> {
  if (repository.branch === null) return repository.head;
  const remote = await gitAs(
    {},
    repository.root,
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/remotes/origin/${repository.branch}`,
  ).catch(() => '');
  return remote.trim() || repository.head;
}
