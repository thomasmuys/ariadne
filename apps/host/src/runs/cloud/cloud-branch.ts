import type { Env } from '../../ai/sign-in-folder.ts';
import { deleteBranch, gitAs, removeWorktree } from '../../git.ts';
import type { RunRow } from '../records/records.ts';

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

/** Where Codex cloud runs are asked to push theirs (`askedBranch`). */
const CODEX_PREFIX = 'codex/ariadne-';
const CODEX_HEADS = `refs/heads/${CODEX_PREFIX}*`;
const CODEX_REMOTES = `refs/remotes/origin/${CODEX_PREFIX}`;
const CODEX_REMOTES_FOLDER = 'refs/remotes/origin/codex/';

/** Most commits read when looking for the sessions' links. */
const MAX_COMMITS = 1_000;

/** Most of a commit's session lines read: one link is a few dozen characters. */
const MAX_TRAILERS_CHARS = 1_000;

/**
 * A `Claude-Session` line's value: the session's link. The session id after
 * its prefix is the same whether Claude Code names it `session_` or `cse_`.
 */
const SESSION_TRAILER =
  /^https:\/\/claude\.ai\/code\/(?:session|cse)_([A-Za-z0-9]{1,128})(?:[?#]\S{0,200})?$/;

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
    `+${CODEX_HEADS}:${CODEX_REMOTES}*`,
  );
}

/** The fetched branches among `names` that Codex cloud runs pushed, by name. */
export async function askedBranches(
  root: string,
  names: ReadonlySet<string>,
): Promise<Map<string, CloudBranch>> {
  const branches = new Map<string, CloudBranch>();
  if (names.size === 0) return branches;
  // `for-each-ref` matches whole path parts: list `codex/` and pick.
  for (const [ref, head] of await cloudHeads(root, CODEX_REMOTES_FOLDER)) {
    const branch = ref.slice('refs/remotes/origin/'.length);
    if (names.has(branch)) branches.set(branch, { branch, head });
  }
  return branches;
}

/**
 * The fetched cloud branches of the sessions in `wanted` (by `sessionKey`),
 * found by the `Claude-Session` lines of their commits since `since`. Only
 * that line of each message is read: the rest comes from the network and
 * may quote other sessions' links. The newest commit wins when two
 * branches link the same session.
 */
export async function sessionBranches(
  root: string,
  since: string,
  wanted: ReadonlySet<string>,
): Promise<Map<string, CloudBranch>> {
  if (wanted.size === 0) return new Map();
  const out = await gitAs(
    {},
    root,
    'log',
    '-z',
    '--source',
    `--remotes=origin/claude/*`,
    `--since=${since}`,
    `--max-count=${MAX_COMMITS}`,
    // NUL between commits; only the session trailers, a 0x1e between them.
    '--format=%S%x1f%(trailers:key=Claude-Session,valueonly,separator=%x1e)',
  );
  const found = new Map<string, string>();
  for (const record of out.split('\0')) {
    const split = record.indexOf('\x1f');
    if (split < 0) continue;
    // `--source` names the branch short (`origin/claude/…`).
    const source = record.slice(0, split).trim();
    const ref = source.startsWith('refs/') ? source : `refs/remotes/${source}`;
    if (!ref.startsWith(CLOUD_REMOTES)) continue;
    for (const value of record
      .slice(split + 1, split + 1 + MAX_TRAILERS_CHARS)
      .split('\x1e')) {
      const key = SESSION_TRAILER.exec(value.trim())?.[1];
      if (key && wanted.has(key) && !found.has(key)) found.set(key, ref);
    }
  }
  if (found.size === 0) return new Map();
  const heads = await cloudHeads(root, CLOUD_REMOTES);
  const branches = new Map<string, CloudBranch>();
  for (const [key, ref] of found) {
    const head = heads.get(ref);
    if (head)
      branches.set(key, {
        branch: `claude/${ref.slice(CLOUD_REMOTES.length)}`,
        head,
      });
  }
  return branches;
}

/** The commit each fetched branch under `remotes` is at, by its ref. */
async function cloudHeads(
  root: string,
  remotes: string,
): Promise<Map<string, string>> {
  const heads = new Map<string, string>();
  const listed = await gitAs(
    {},
    root,
    'for-each-ref',
    '--format=%(refname)%09%(objectname)',
    remotes,
  );
  for (const line of listed.split('\n')) {
    const [ref, head] = line.split('\t');
    if (ref && head) heads.set(ref, head.trim());
  }
  return heads;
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
 * the worktree, with a new local branch of the same name, the first time,
 * and moves it on after. A local branch by that name that is not the run's
 * own is the user's (continued here with `claude --teleport`, say): it is
 * left alone and the work waits.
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
    () => true,
    () => false,
  );
  if (local)
    throw new CloudBranchTaken(
      `The branch ${cloud.branch} is already in the folder (continued here, or made by hand), so the cloud session’s work is not brought back for review. Look at it in the folder, or rename that branch to bring the work back.`,
    );
  await gitAs(
    {},
    root,
    'worktree',
    'add',
    '-b',
    cloud.branch,
    '--',
    worktree.dir,
    cloud.head,
  );
}

/**
 * Takes back what `checkOutCloudWork` made the first time, for an answer
 * that came too late: the worktree and the branch it made.
 */
export async function undoCloudWork(
  root: string,
  dir: string,
  branch: string,
): Promise<void> {
  await removeWorktree(root, dir).catch(() => {});
  await deleteBranch(root, branch).catch(() => {});
}

/** Whether `branch` is checked out in a worktree, the folder's own included. */
export async function isCheckedOut(
  root: string,
  branch: string,
): Promise<boolean> {
  const out = await gitAs({}, root, 'worktree', 'list', '--porcelain');
  return out.split('\n').some((line) => line === `branch refs/heads/${branch}`);
}

/**
 * Where a Codex cloud run's work is found. A Codex Cloud thread leaves no
 * mark on its commits and Codex has no command that lists a thread's
 * branch, so its prompt asks it to push to this branch, named for the run
 * (`withBranchAsk`). Claude Code runs need none: undefined for them.
 */
export function askedBranch(
  run: Pick<RunRow, 'id' | 'where' | 'harness'>,
): string | undefined {
  if (run.where !== 'cloud' || run.harness !== 'codex') return undefined;
  return `${CODEX_PREFIX}${run.id.replaceAll('-', '').slice(0, 12)}`;
}

/** A local branch of the user's has the cloud branch's name. */
export class CloudBranchTaken extends Error {}
