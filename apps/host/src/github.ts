import { z } from 'zod';
import type { Env } from './ai/sign-in-folder.ts';
import {
  findProgram,
  GitError,
  gitAs,
  MAX_TITLE_CHARS,
  MISSING,
  run,
  runProgram,
  SEARCH_TIMEOUT_MS,
} from './git.ts';

/**
 * GitHub through its CLI, `gh`: who it is signed in as, pushing and
 * opening a run's pull request as the run's identity, and finding pull
 * requests by title. Each call runs with a timeout, like `git.ts`.
 */

/** How a pull request is opened: as which identity, if one says. */
export interface PushAs {
  /** The identity's Git and GitHub over the environment. */
  overlay: Env;
  /**
   * The GitHub account `gh` must be signed in as before anything is
   * pushed; null to push as whoever the computer is signed in as.
   */
  github: string | null;
  /** Says why this identity can't push, if it can't. */
  refusal?: string | undefined;
}

/**
 * The GitHub account `gh` (the one at `program`, or the one found) is
 * signed in as with `overlay`.
 */
export async function gitHubLogin(
  cwd: string,
  overlay: Env,
  program?: string,
): Promise<string> {
  let out: string;
  const args = ['api', 'user', '--jq', '.login'];
  try {
    out = await (program === undefined
      ? run('gh', args, cwd, { timeout: SEARCH_TIMEOUT_MS, overlay })
      : runProgram(program, args, cwd, {
          timeout: SEARCH_TIMEOUT_MS,
          overlay,
        }));
  } catch (error) {
    if (error instanceof GitError && error.message === MISSING.gh) throw error;
    throw new GitError(
      `GitHub did not say who is signed in: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const login = out.trim();
  if (!/^[A-Za-z0-9-]{1,39}$/.test(login))
    throw new GitError('GitHub did not say who is signed in.');
  return login;
}

/**
 * Checks `gh` is signed in as `as.github` (case aside), before a push.
 * Throws `GitError` saying who it is signed in as otherwise.
 */
export async function checkGitHubAccount(
  cwd: string,
  as: PushAs,
): Promise<void> {
  if (as.refusal) throw new GitError(as.refusal);
  if (as.github === null) return;
  let login: string;
  try {
    login = await gitHubLogin(cwd, as.overlay);
  } catch (error) {
    if (error instanceof GitError && error.message === MISSING.gh) throw error;
    const said = error instanceof Error ? error.message : String(error);
    // Signed out answers 401 or tells to log in; anything else (offline, a
    // timeout) is said as it is, so nobody signs in again for nothing.
    throw new GitError(
      /\b401\b|auth login|not logged in/i.test(said)
        ? `GitHub is not signed in as ${as.github} here. Sign in to GitHub in Settings › Identities, then try again.`
        : `Could not ask GitHub who is signed in, so nothing was pushed: ${said}`,
    );
  }
  if (login.toLowerCase() !== as.github.toLowerCase())
    throw new GitError(
      `GitHub is signed in as ${login}, not ${as.github}. Sign in as ${as.github} in Settings › Identities, then try again.`,
    );
}

/** The pull request a run opens. */
export interface PullRequestAsked {
  /** The branch to merge into: the one the run started from, if any. */
  base: string | null;
  branch: string;
  title: string;
  body: string;
}

/**
 * Pushes `branch` to `origin` and opens a pull request for it with `gh`,
 * into `base` when given, as the run's identity: `gh` must be signed in as
 * its GitHub account first. Returns the pull request's address.
 */
export async function openPullRequest(
  root: string,
  { base, branch, title, body }: PullRequestAsked,
  as: PushAs = { overlay: {}, github: null },
): Promise<string> {
  // Looked for first, so a missing `gh` does not leave a pushed branch.
  if (!(await findProgram('gh'))) throw new GitError(MISSING.gh);
  await checkGitHubAccount(root, as);
  await gitAs(
    as.overlay,
    root,
    'push',
    '--set-upstream',
    'origin',
    `${branch}:${branch}`,
  );
  const gh = (args: string[]) => run('gh', args, root, { overlay: as.overlay });
  let out: string;
  try {
    out = await gh([
      'pr',
      'create',
      '--head',
      branch,
      ...(base ? ['--base', base] : []),
      '--title',
      title,
      '--body',
      body,
    ]);
  } catch (error) {
    // Opened by an earlier try that failed after it: find that one.
    if (!(error instanceof GitError) || !/already exists/i.test(error.message))
      throw error;
    out = await gh(['pr', 'view', branch, '--json', 'url', '--jq', '.url']);
  }
  const url = out
    .split('\n')
    .map((line) => line.trim())
    .reverse()
    .find((line) => /^https:\/\/\S+$/.test(line));
  if (!url) throw new GitError('gh did not say where the pull request is.');
  return url;
}

/** A pull request as `gh` tells it. */
export interface FoundPullRequest {
  number: number;
  title: string;
  url: string;
  state: 'open' | 'closed' | 'merged';
}

/** What `gh pr list --json number,title,url,state` prints. */
const GhPullRequests = z.array(
  z.object({
    number: z.number().int().positive(),
    title: z.string(),
    url: z.url({ protocol: /^https$/ }),
    state: z.string(),
  }),
);

/**
 * Pull requests of the GitHub repository `repository` (`owner/name`, the
 * one at `root`) whose title has `words`, through the GitHub CLI and the
 * account it is signed in with (or `GH_TOKEN`). Throws `GitError` when `gh`
 * is missing, signed out or offline.
 */
export async function pullRequestsTitled(
  root: string,
  repository: string,
  words: string,
  limit: number,
): Promise<FoundPullRequest[]> {
  const out = await run(
    'gh',
    [
      'pr',
      'list',
      // Named, since a clone with several GitHub remotes makes `gh` ask.
      '--repo',
      repository,
      '--state',
      'all',
      '--search',
      `"${words.replace(/"/g, '')}" in:title`,
      '--limit',
      String(limit),
      '--json',
      'number,title,url,state',
    ],
    root,
    { timeout: SEARCH_TIMEOUT_MS },
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(out);
  } catch {
    throw new GitError('gh did not answer with a list of pull requests.');
  }
  const list = GhPullRequests.safeParse(parsed);
  if (!list.success)
    throw new GitError('gh did not answer with a list of pull requests.');
  return list.data.slice(0, limit).map(({ number, title, url, state }) => ({
    number,
    title: title.slice(0, MAX_TITLE_CHARS),
    url,
    state: state === 'MERGED' ? 'merged' : state === 'OPEN' ? 'open' : 'closed',
  }));
}
