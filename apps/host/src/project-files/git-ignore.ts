import { execFile } from 'node:child_process';
import { findProgram, gitEnv } from '../git.ts';

/** Longest a look at what Git ignores may take while a view waits. */
const GIT_TIMEOUT_MS = 10_000;
/** Most a listing of a repository's files may print. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
/**
 * Settings for read-only looks into folders the user linked, which may be
 * repositories someone else made: `core.fsmonitor` names a program Git
 * would run on its own while reading the index.
 */
const SAFE_CONFIG = ['-c', 'core.fsmonitor=false'];

/** Git's exit code when the folder is in no repository (or it can't say). */
const NOT_A_REPOSITORY = 128;

/**
 * Runs Git in `cwd`, with `input` on its standard input; resolves to its
 * exit code and what it printed, `missing` without Git, or `failed` when it
 * timed out or printed too much.
 */
async function git(
  cwd: string,
  args: readonly string[],
  input = '',
): Promise<{ code: number; stdout: string } | 'missing' | 'failed'> {
  const program = await findProgram('git');
  if (!program) return 'missing';
  return new Promise((resolve) => {
    const child = execFile(
      program,
      [...SAFE_CONFIG, ...args],
      {
        cwd,
        env: gitEnv(),
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
        encoding: 'utf8',
      },
      (error, stdout) => {
        const code = error ? error.code : 0;
        // A string code is a failure to start or a kill, not an exit.
        resolve(typeof code === 'number' ? { code, stdout } : 'failed');
      },
    );
    // Git may exit before reading it all; the callback reports how it ended.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

/**
 * Which of `paths` (relative to `cwd`, folders ending in `/`) Git ignores
 * there. Empty when `cwd` is in no repository or Git can't say: then
 * nothing is hidden.
 */
export async function ignoredPaths(
  cwd: string,
  paths: readonly string[],
): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const answer = await git(
    cwd,
    ['check-ignore', '-z', '--stdin'],
    paths.join('\0'),
  );
  // 0: some are ignored, 1: none are; anything else: not a repository.
  if (typeof answer === 'string' || answer.code > 1) return new Set();
  return new Set(answer.stdout.split('\0').filter(Boolean));
}

/**
 * Every file Git does not ignore under `folder`, tracked or not, relative
 * to it with `/`. `outside` when `folder` is in no repository (or there is
 * no Git), `failed` when Git took too long or listed too much: walking the
 * folder then would read every ignored build folder, at the worst time.
 */
export async function unignoredFiles(
  folder: string,
): Promise<string[] | 'outside' | 'failed'> {
  const answer = await git(folder, [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
  ]);
  if (answer === 'missing') return 'outside';
  if (answer === 'failed') return 'failed';
  if (answer.code === NOT_A_REPOSITORY) return 'outside';
  if (answer.code !== 0) return 'failed';
  return [...new Set(answer.stdout.split('\0'))].filter(
    // A repository inside this one shows as its folder, ending in `/`.
    (path) => path !== '' && !path.endsWith('/'),
  );
}
