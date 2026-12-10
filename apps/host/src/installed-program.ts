import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { delimiter, join } from 'node:path';

/**
 * Finding a program the user installed (Claude Code, Codex, Gemini CLI), the
 * way a terminal would. Apps opened from a desktop get a short PATH (macOS gives
 * them `/usr/bin:/bin`), so callers add the usual install folders too.
 */

/** Where to look. Tests pass their own. */
export interface ProgramSearch {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  home: string;
}

/** Longest a search may take; a stale network folder on PATH can hang. */
const SEARCH_TIMEOUT_MS = 5_000;

/** Joins a path the way `platform` writes them. */
export function joinFor(
  platform: NodeJS.Platform,
): (...parts: string[]) => string {
  return platform === 'win32'
    ? (...parts) => parts.join('\\').replace(/[\\/]+/g, '\\')
    : (...parts) => join(...parts);
}

/** `name` (with `.exe` on Windows) in every absolute folder on PATH. */
export function onPath(search: ProgramSearch, name: string): string[] {
  const { platform, env } = search;
  const windows = platform === 'win32';
  const sep = windows ? ';' : platform === process.platform ? delimiter : ':';
  const exe = windows ? `${name}.exe` : name;
  const pathVar = windows
    ? (Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ??
      '')
    : (env['PATH'] ?? '');
  const joinPath = joinFor(platform);
  return (
    pathVar
      .split(sep)
      .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
      // A relative entry would depend on the folder the host started in.
      .filter((dir) =>
        windows ? /^[a-z]:[\\/]|^\\\\/i.test(dir) : dir.startsWith('/'),
      )
      .map((dir) => joinPath(dir, exe))
  );
}

/**
 * The real path of `path` when it is a file this process may run, else
 * undefined.
 */
export async function runnableFile(path: string): Promise<string | undefined> {
  try {
    if (!(await stat(path)).isFile()) return undefined;
    if (process.platform !== 'win32') await access(path, constants.X_OK);
    return await realpath(path);
  } catch {
    return undefined;
  }
}

/**
 * The first candidate `resolve` turns into a program to start, else
 * `fallback()`. Gives up on the candidates after a few seconds.
 */
export async function findFirst<T = string>(
  candidates: string[],
  resolve: (candidate: string) => Promise<T | undefined>,
  fallback: () => T | undefined = () => undefined,
): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const found = await Promise.race([
    (async () => {
      for (const candidate of candidates) {
        const program = await resolve(candidate);
        if (program !== undefined) return program;
      }
      return fallback();
    })(),
    new Promise<T | undefined>((done) => {
      timer = setTimeout(() => done(fallback()), SEARCH_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  return found;
}

/** Longest `--version` may take; a first start of a Node tool can be slow. */
const VERSION_TIMEOUT_MS = 15_000;
/** Most output read from `--version`. */
const MAX_VERSION_BYTES = 16 * 1024;

/**
 * The version in what a program printed for `--version`, such as `2.1.3`
 * from `2.1.3 (Claude Code)` or `codex-cli 0.175.0`; undefined when none.
 */
export function versionIn(output: string): string | undefined {
  return /\b(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.]{1,40})?)/.exec(
    output.slice(0, 2_000),
  )?.[1];
}

/**
 * What version the program says it is, from `<command> <args> --version`;
 * undefined when it did not say in time.
 */
export function programVersion(
  command: string,
  args: string[],
  env: Record<string, string | undefined>,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      command,
      [...args, '--version'],
      {
        env,
        timeout: VERSION_TIMEOUT_MS,
        maxBuffer: MAX_VERSION_BYTES,
        windowsHide: true,
      },
      (_error, stdout) => resolve(versionIn(String(stdout))),
    );
  });
}
