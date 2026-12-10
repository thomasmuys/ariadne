import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { z } from 'zod';

/**
 * Git and the GitHub CLI for queued runs: each works on its own branch in
 * its own worktree, and the user reviews, keeps or throws away that branch.
 * Everything here is async with a timeout, so a slow repository never
 * blocks the host.
 */

/** A Git or `gh` command that failed, with what it printed. */
export class GitError extends Error {}

/** Longest a Git command may take. Pushing can be slow; status is not. */
const GIT_TIMEOUT_MS = 120_000;
/** Most a command may print; diffs are cut long before this. */
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
/** Longest error text kept from a failed command. */
const MAX_ERROR_CHARS = 1_000;

/**
 * Variables that would point Git at another repository or make it ask on a
 * terminal nobody sees. Everything else, such as the user's identity and
 * credentials helpers, comes through.
 */
const DROPPED_ENV = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_COMMON_DIR',
  'ELECTRON_RUN_AS_NODE',
]);

/** The environment Git and `gh` run in: no repository overrides, no prompts. */
export function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (DROPPED_ENV.has(key.toUpperCase())) continue;
    if (key.toUpperCase().startsWith('ARIADNE_')) continue;
    env[key] = value;
  }
  env['GIT_TERMINAL_PROMPT'] = '0';
  env['GH_PROMPT_DISABLED'] = '1';
  return env;
}

async function isFile(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    if (process.platform !== 'win32') await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Places a program can be: PATH first, then the usual install folders, since
 * apps opened from a desktop get a short PATH.
 */
export function programCandidates(
  name: 'git' | 'gh',
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const windows = platform === 'win32';
  const exe = windows ? `${name}.exe` : name;
  const pathVar = windows
    ? (Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ??
      '')
    : (env['PATH'] ?? '');
  const dirs = pathVar
    .split(windows ? ';' : delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter((dir) =>
      windows ? /^[a-z]:[\\/]|^\\\\/i.test(dir) : dir.startsWith('/'),
    );
  if (windows) {
    const programFiles = env['ProgramFiles'] ?? 'C:\\Program Files';
    dirs.push(
      name === 'git'
        ? `${programFiles}\\Git\\cmd`
        : `${programFiles}\\GitHub CLI`,
    );
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  }
  const joinPath = (dir: string) =>
    windows ? `${dir.replace(/[\\/]+$/, '')}\\${exe}` : join(dir, exe);
  return [...new Set(dirs.map(joinPath))];
}

const found = new Map<string, Promise<string | undefined>>();

/** The program to run, looked for once per host. */
export function findProgram(name: 'git' | 'gh'): Promise<string | undefined> {
  let search = found.get(name);
  if (!search) {
    search = (async () => {
      for (const candidate of programCandidates(name))
        if (await isFile(candidate)) return candidate;
      return undefined;
    })();
    found.set(name, search);
    // Installing it later should work without restarting Ariadne.
    void search.then((path) => {
      if (!path) found.delete(name);
    });
  }
  return search;
}

const MISSING: Record<'git' | 'gh', string> = {
  git: 'Git is not installed on this computer.',
  gh: 'Opening a pull request needs the GitHub CLI (`gh`). Install it and sign in with `gh auth login`, or keep the branch instead.',
};

/** Runs a program and returns what it printed. Throws `GitError` on failure. */
async function run(
  name: 'git' | 'gh',
  args: readonly string[],
  cwd: string,
  timeout = GIT_TIMEOUT_MS,
): Promise<string> {
  const program = await findProgram(name);
  if (!program) throw new GitError(MISSING[name]);
  return new Promise((resolve, reject) => {
    execFile(
      program,
      args,
      {
        cwd,
        env: gitEnv(),
        timeout,
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(stdout);
          return;
        }
        const said = (stderr || stdout || error.message).trim();
        reject(
          new GitError(
            said.length > MAX_ERROR_CHARS
              ? `${said.slice(0, MAX_ERROR_CHARS)}…`
              : said,
          ),
        );
      },
    );
  });
}

const git = (cwd: string, ...args: string[]) => run('git', args, cwd);

/**
 * Where `folder` sits in its repository: the repository's top folder and
 * the folder's path inside it (with `/`, empty for the top). Undefined when
 * the folder is not in a Git repository that has a commit.
 */
export async function repositoryOf(folder: string): Promise<
  | {
      root: string;
      prefix: string;
      head: string;
      /** The branch checked out, or null when HEAD is detached. */
      branch: string | null;
    }
  | undefined
> {
  try {
    const out = await git(
      folder,
      'rev-parse',
      '--show-toplevel',
      '--show-prefix',
      'HEAD',
    );
    const [root, prefix, head] = out.split('\n');
    if (!root || !head || !/^[0-9a-f]{40,64}$/.test(head)) return undefined;
    const branch = (
      await git(folder, 'symbolic-ref', '--quiet', '--short', 'HEAD').catch(
        () => '',
      )
    ).trim();
    return { root, prefix: prefix ?? '', head, branch: branch || null };
  } catch (error) {
    if (error instanceof GitError && error.message === MISSING.git) throw error;
    return undefined;
  }
}

/**
 * The main repository's top folder, found from one of its worktrees.
 * Undefined when the worktree is gone.
 */
export async function mainRoot(worktree: string): Promise<string | undefined> {
  try {
    const common = (
      await git(
        worktree,
        'rev-parse',
        '--path-format=absolute',
        '--git-common-dir',
      )
    ).trim();
    return common ? dirname(common) : undefined;
  } catch (error) {
    if (error instanceof GitError && error.message === MISSING.git) throw error;
    return undefined;
  }
}

/** A branch name for a run: `ariadne/` and words from its title. */
export function branchName(title: string, id: string): string {
  const words = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return `ariadne/${words || 'run'}-${id.slice(0, 8)}`;
}

/** Makes a worktree at `dir` on a new branch that starts at `base`. */
export async function addWorktree(
  root: string,
  dir: string,
  branch: string,
  base: string,
): Promise<void> {
  // A start that failed half way may have made the branch already.
  const exists = await git(
    root,
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/heads/${branch}`,
  ).then(
    () => true,
    () => false,
  );
  if (exists) await git(root, 'worktree', 'add', '--', dir, branch);
  else await git(root, 'worktree', 'add', '-b', branch, '--', dir, base);
}

/** Removes a worktree, whatever is left in it. Gone already is fine. */
export async function removeWorktree(root: string, dir: string): Promise<void> {
  try {
    await git(root, 'worktree', 'remove', '--force', '--', dir);
  } catch (error) {
    // Deleted by hand: tell Git to forget it.
    await git(root, 'worktree', 'prune').catch(() => {});
    if (
      !(error instanceof GitError) ||
      /not a working tree/i.test(error.message)
    )
      return;
    throw error;
  }
}

export async function deleteBranch(
  root: string,
  branch: string,
): Promise<void> {
  try {
    await git(root, 'branch', '-D', '--', branch);
  } catch (error) {
    if (error instanceof GitError && /not found/i.test(error.message)) return;
    throw error;
  }
}

/** Stages everything in a worktree, new files included, so diffs see them. */
async function stageAll(worktree: string): Promise<void> {
  await git(worktree, 'add', '--all');
}

/**
 * How many lines each file adds and removes between `base` and what is
 * staged (or `branch`, once the worktree is gone).
 */
function parseNumstat(out: string): {
  path: string;
  added: number | null;
  removed: number | null;
}[] {
  const files = [];
  for (const line of out.split('\n')) {
    const [added, removed, ...rest] = line.split('\t');
    const path = rest.join('\t');
    if (!path || added === undefined || removed === undefined) continue;
    files.push({
      path,
      added: added === '-' ? null : Number(added),
      removed: removed === '-' ? null : Number(removed),
    });
  }
  return files;
}

/** No renames: each file shows under one path, with its own counts. */
const DIFF_OPTIONS = ['--no-color', '--no-ext-diff', '--no-renames'];

export interface Diff {
  files: { path: string; added: number | null; removed: number | null }[];
  diff: string;
  truncated: boolean;
}

/**
 * The changes since `base`: in the worktree when there is one (committed or
 * not, new files included), else on the branch.
 */
export async function diffSince(
  where: { worktree: string } | { root: string; branch: string },
  base: string,
  maxChars: number,
): Promise<Diff> {
  let args: string[];
  let cwd: string;
  if ('worktree' in where) {
    cwd = where.worktree;
    await stageAll(cwd);
    args = ['diff', '--cached', ...DIFF_OPTIONS, base];
  } else {
    cwd = where.root;
    args = ['diff', ...DIFF_OPTIONS, base, where.branch];
  }
  // Paths as they are (no quoting), so the patch and the counts agree.
  const [numstat, patch] = await Promise.all([
    git(cwd, '-c', 'core.quotePath=false', ...args, '--numstat'),
    git(cwd, '-c', 'core.quotePath=false', ...args),
  ]);
  return {
    files: parseNumstat(numstat),
    diff: patch.length > maxChars ? patch.slice(0, maxChars) : patch,
    truncated: patch.length > maxChars,
  };
}

/**
 * Commits whatever the worktree holds that is not committed yet. Uses the
 * user's Git identity, and Ariadne's only when they have none set.
 */
export async function commitAll(
  worktree: string,
  message: string,
): Promise<void> {
  await stageAll(worktree);
  const status = await git(worktree, 'status', '--porcelain');
  if (!status.trim()) return;
  const identity: string[] = [];
  const name = await git(worktree, 'config', 'user.name').catch(() => '');
  const email = await git(worktree, 'config', 'user.email').catch(() => '');
  if (!name.trim()) identity.push('-c', 'user.name=Ariadne');
  if (!email.trim()) identity.push('-c', 'user.email=ariadne@localhost');
  await git(worktree, ...identity, 'commit', '--no-verify', '-m', message);
}

/**
 * Pushes `branch` to `origin` and opens a pull request for it with `gh`,
 * into `base` when given (the branch the run started from). Returns the
 * pull request's address.
 */
export async function openPullRequest(
  root: string,
  base: string | null,
  branch: string,
  title: string,
  body: string,
): Promise<string> {
  // Looked for first, so a missing `gh` does not leave a pushed branch.
  if (!(await findProgram('gh'))) throw new GitError(MISSING.gh);
  await git(root, 'push', '--set-upstream', 'origin', `${branch}:${branch}`);
  let out: string;
  try {
    out = await run(
      'gh',
      [
        'pr',
        'create',
        '--head',
        branch,
        ...(base ? ['--base', base] : []),
        '--title',
        title,
        '--body',
        body,
      ],
      root,
    );
  } catch (error) {
    // Opened by an earlier try that failed after it: find that one.
    if (!(error instanceof GitError) || !/already exists/i.test(error.message))
      throw error;
    out = await run(
      'gh',
      ['pr', 'view', branch, '--json', 'url', '--jq', '.url'],
      root,
    );
  }
  const url = out
    .split('\n')
    .map((line) => line.trim())
    .reverse()
    .find((line) => /^https:\/\/\S+$/.test(line));
  if (!url) throw new GitError('gh did not say where the pull request is.');
  return url;
}

/** A commit whose message mentions something, as `git log` tells it. */
export interface LoggedCommit {
  sha: string;
  subject: string;
  author: string;
  /** When it was written, as ISO 8601 in UTC. */
  at: string;
}

/** Longest commit subject or pull request title kept. */
const MAX_TITLE_CHARS = 300;
/**
 * A history search or a pull request search runs each time a task opens:
 * give up on it long before a push would.
 */
const SEARCH_TIMEOUT_MS = 20_000;

/**
 * The newest commits on any branch of the repository at `root` whose message
 * matches `pattern`, an extended regular expression, at most `limit`.
 */
export async function commitsMatching(
  root: string,
  pattern: string,
  limit: number,
): Promise<LoggedCommit[]> {
  const out = await run(
    'git',
    [
      'log',
      '--all',
      // NUL between commits: the only byte a commit message cannot hold.
      '-z',
      '--extended-regexp',
      `--grep=${pattern}`,
      `--max-count=${limit}`,
      // The subject goes last, so a separator inside it stays in it.
      '--format=%H%x1f%an%x1f%aI%x1f%s',
    ],
    root,
    SEARCH_TIMEOUT_MS,
  );
  const commits: LoggedCommit[] = [];
  for (const record of out.split('\0')) {
    const [sha, author, at, ...subject] = record.trim().split('\x1f');
    if (!sha || !/^[0-9a-f]{40,64}$/.test(sha) || at === undefined) continue;
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) continue;
    commits.push({
      sha,
      author: (author ?? '').slice(0, MAX_TITLE_CHARS),
      at: date.toISOString(),
      subject: subject.join('\x1f').slice(0, MAX_TITLE_CHARS),
    });
  }
  return commits;
}

/** Where `origin` of the repository at `root` points, if it has one. */
export async function originUrl(root: string): Promise<string | undefined> {
  const url = await git(root, 'remote', 'get-url', 'origin').catch(() => '');
  return url.trim() || undefined;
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
    SEARCH_TIMEOUT_MS,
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
