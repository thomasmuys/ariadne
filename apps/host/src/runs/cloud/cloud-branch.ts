import type { Env } from '../../ai/sign-in-folder.ts';
import { gitAs } from '../../git.ts';

/**
 * Finding a cloud run's work on GitHub. A Claude Code cloud session works
 * on a branch it names itself (`claude/<words>-<letters>`, 2.1.345), and
 * Claude Code has no command that lists a session's branch. Each commit it
 * makes ends with a `Claude-Session:` line linking its session (on unless
 * the user turns `attribution` off), so the branch is the one whose new
 * commits link the run's session.
 */

/** Where cloud sessions push their branches, on GitHub and here. */
const CLOUD_HEADS = 'refs/heads/claude/*';
const CLOUD_REMOTES = 'refs/remotes/origin/claude/';

/** Most commits read when looking for the sessions' links. */
const MAX_COMMITS = 1_000;

/**
 * A session's link in a commit message. The session id after its prefix is
 * the same whether Claude Code names it `session_` or `cse_`.
 */
const SESSION_LINK = /claude\.ai\/code\/(?:session|cse)_([A-Za-z0-9]{1,128})/g;

/** The part of a session id both of its forms share. */
export function sessionKey(sessionId: string): string | undefined {
  return /^(?:session|cse)_([A-Za-z0-9]{1,128})$/.exec(sessionId)?.[1];
}

/** A cloud session's branch as fetched: its name on GitHub and its commit. */
export interface CloudBranch {
  branch: string;
  head: string;
}

/**
 * Brings the cloud sessions' branches over from GitHub as remote-tracking
 * branches, as the run's identity: one fetch for every run in the folder.
 */
export async function fetchCloudBranches(
  root: string,
  overlay: Env,
): Promise<void> {
  await gitAs(
    overlay,
    root,
    'fetch',
    '--quiet',
    '--no-tags',
    '--prune',
    'origin',
    `+${CLOUD_HEADS}:${CLOUD_REMOTES}*`,
  );
}

/**
 * The fetched cloud branches, by the sessions their commits since `since`
 * link. The newest commit wins when two branches link the same session.
 */
export async function sessionBranches(
  root: string,
  since: string,
): Promise<Map<string, CloudBranch>> {
  const out = await gitAs(
    {},
    root,
    'log',
    '-z',
    '--source',
    `--remotes=origin/claude/*`,
    `--since=${since}`,
    `--max-count=${MAX_COMMITS}`,
    // NUL between commits: the only byte a commit message cannot hold.
    '--format=%S%x1f%B',
  );
  const found = new Map<string, string>();
  for (const record of out.split('\0')) {
    const split = record.indexOf('\x1f');
    if (split < 0) continue;
    // `--source` names the branch short (`origin/claude/…`).
    const source = record.slice(0, split).trim();
    const ref = source.startsWith('refs/') ? source : `refs/remotes/${source}`;
    if (!ref.startsWith(CLOUD_REMOTES)) continue;
    for (const [, key] of record.slice(split + 1).matchAll(SESSION_LINK))
      if (key && !found.has(key)) found.set(key, ref);
  }
  const branches = new Map<string, CloudBranch>();
  for (const [key, ref] of found) {
    const head = (await gitAs({}, root, 'rev-parse', '--verify', ref)).trim();
    branches.set(key, {
      branch: `claude/${ref.slice(CLOUD_REMOTES.length)}`,
      head,
    });
  }
  return branches;
}

/** Where `branch` and the commit a run started from meet. */
export async function forkPoint(
  root: string,
  start: string,
  head: string,
): Promise<string | undefined> {
  const out = await gitAs({}, root, 'merge-base', start, head).catch(() => '');
  return out.trim() || undefined;
}

/** Whether `head` has commits beyond `base`. */
export async function hasCommitsSince(
  root: string,
  base: string,
  head: string,
): Promise<boolean> {
  const out = await gitAs({}, root, 'rev-list', '--count', `${base}..${head}`);
  return Number.parseInt(out.trim(), 10) > 0;
}

/**
 * Checks out the cloud branch's latest commit in the run's worktree: makes
 * the worktree, with a local branch of the same name, the first time, and
 * moves it on after. A local branch by that name that the cloud's does not
 * build on is the user's own: it is left alone and the work waits.
 */
export async function checkOutCloudWork(
  root: string,
  worktree: { dir: string; exists: boolean },
  cloud: CloudBranch,
): Promise<void> {
  if (worktree.exists) {
    await gitAs({}, worktree.dir, 'merge', '--ff-only', '--quiet', cloud.head);
    return;
  }
  const local = await gitAs(
    {},
    root,
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/heads/${cloud.branch}`,
  ).then(
    (out) => out.trim(),
    () => undefined,
  );
  if (local !== undefined && local !== cloud.head) {
    const behind = await gitAs(
      {},
      root,
      'merge-base',
      '--is-ancestor',
      local,
      cloud.head,
    ).then(
      () => true,
      () => false,
    );
    if (!behind)
      throw new CloudBranchTaken(
        `A branch named ${cloud.branch} is already in the folder with other commits, so the cloud session’s work can’t be brought back next to it. Rename or delete that branch, or continue the session here.`,
      );
  }
  // `-B` only moves a branch the cloud's builds on, checked just above.
  await gitAs(
    {},
    root,
    'worktree',
    'add',
    '-B',
    cloud.branch,
    '--',
    worktree.dir,
    cloud.head,
  );
}

/** A local branch of the user's has the cloud branch's name. */
export class CloudBranchTaken extends Error {}
