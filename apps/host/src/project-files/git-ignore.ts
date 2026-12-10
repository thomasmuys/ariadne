import { execFile } from 'node:child_process';
import { findProgram, gitEnv } from '../git.ts';

/** Longest a look at what Git ignores may take while a view waits. */
const GIT_TIMEOUT_MS = 10_000;
/** Most a listing of a repository's files may print. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
/**
 * Runs Git in `cwd`, with `input` on its standard input; resolves to its
 * exit code and what it printed.
 */
async function git(
  cwd: string,
  args: readonly string[],
  input = '',
): Promise<{ code: number; stdout: string } | undefined> {
  const program = await findProgram('git');
  if (!program) return undefined;
  return new Promise((resolve) => {
    const child = execFile(
      program,
      args,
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
        resolve(typeof code === 'number' ? { code, stdout } : undefined);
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
  if (!answer || answer.code > 1) return new Set();
  return new Set(answer.stdout.split('\0').filter(Boolean));
}

/**
 * Every file Git does not ignore under `folder`, tracked or not, relative
 * to it with `/`. Undefined when `folder` is in no repository.
 */
export async function unignoredFiles(
  folder: string,
): Promise<string[] | undefined> {
  const answer = await git(folder, [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
  ]);
  if (answer?.code !== 0) return undefined;
  return [...new Set(answer.stdout.split('\0'))].filter(
    // A repository inside this one shows as its folder, ending in `/`.
    (path) => path !== '' && !path.endsWith('/'),
  );
}
