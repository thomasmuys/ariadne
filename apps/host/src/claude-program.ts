import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

/**
 * Finding the Claude Code program a run starts. Runs use the user's own
 * installed `claude`, signed in with `claude auth login`, so they count
 * against their Claude subscription. Ariadne never ships or signs in to
 * Claude Code itself; the Agent SDK's own copy is only there in development.
 */

/** Where to look, and how. Tests pass their own. */
export interface ClaudeSearch {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  home: string;
  /** True when `path` is a file this process may run. */
  runnable: (path: string) => Promise<boolean>;
  /** The Agent SDK's own Claude Code, when it is installed next to it. */
  sdkOwn: () => string | undefined;
}

/** Longest the search may take; a stale network folder on PATH can hang. */
const SEARCH_TIMEOUT_MS = 5_000;

/** What a run says when no Claude Code is found. */
export const NO_CLAUDE_TEXT =
  'Claude Code is not installed on this computer. Install it (https://code.claude.com/docs/en/setup), sign in once with `claude auth login` in a terminal, then reply to try again.';

async function runnable(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    // Old npm installs link `claude` to a Node script, which needs a `node`
    // that an app's short PATH may lack: only the native program will do.
    if (/\.[cm]?js$/i.test(await realpath(path))) return false;
    if (process.platform !== 'win32') await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The Agent SDK's platform binary, which `pnpm install` puts next to it. */
function sdkOwn(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const sdk = require.resolve('@anthropic-ai/claude-agent-sdk');
    const name = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
    const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
    return createRequire(sdk).resolve(`${name}/${exe}`);
  } catch {
    // Bundled into the packaged host: there is no node_modules to look in.
    return undefined;
  }
}

/**
 * Places an installed Claude Code can be, best first. Apps opened from a
 * desktop get a short PATH (macOS gives them `/usr/bin:/bin`), so the usual
 * install folders are listed too.
 */
export function claudeCandidates(
  search: Pick<ClaudeSearch, 'platform' | 'env' | 'home'>,
): string[] {
  const { platform, env, home } = search;
  const windows = platform === 'win32';
  const sep = windows ? ';' : platform === process.platform ? delimiter : ':';
  const exe = windows ? 'claude.exe' : 'claude';
  const pathVar = windows
    ? (Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ??
      '')
    : (env['PATH'] ?? '');
  const joinPath = (...parts: string[]) =>
    windows ? parts.join('\\').replace(/[\\/]+/g, '\\') : join(...parts);
  const candidates = pathVar
    .split(sep)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    // A relative entry would depend on the folder the host started in.
    .filter((dir) =>
      windows ? /^[a-z]:[\\/]|^\\\\/i.test(dir) : dir.startsWith('/'),
    )
    .map((dir) => joinPath(dir, exe));
  // The native installer's place, on every platform.
  candidates.push(joinPath(home, '.local', 'bin', exe));
  if (windows) {
    const appData = env['APPDATA'];
    const localAppData = env['LOCALAPPDATA'];
    if (appData)
      candidates.push(
        joinPath(
          appData,
          'npm',
          'node_modules',
          '@anthropic-ai',
          'claude-code',
          'bin',
          exe,
        ),
      );
    if (localAppData)
      candidates.push(
        joinPath(localAppData, 'Microsoft', 'WinGet', 'Links', exe),
      );
  } else {
    candidates.push(joinPath(home, '.claude', 'local', exe));
    if (platform === 'darwin')
      candidates.push('/opt/homebrew/bin/claude', '/usr/local/bin/claude');
    else candidates.push('/usr/local/bin/claude', '/usr/bin/claude');
  }
  return [...new Set(candidates)];
}

/**
 * The Claude Code to start: an installed `claude` first, then the Agent
 * SDK's own copy (development only). Undefined when there is none.
 */
export async function findClaude(
  search: Partial<ClaudeSearch> = {},
): Promise<string | undefined> {
  const full: ClaudeSearch = {
    platform: process.platform,
    env: process.env,
    home: homedir(),
    runnable,
    sdkOwn,
    ...search,
  };
  let timer: NodeJS.Timeout | undefined;
  const found = await Promise.race([
    (async () => {
      for (const candidate of claudeCandidates(full)) {
        if (await full.runnable(candidate)) return candidate;
      }
      return full.sdkOwn();
    })(),
    new Promise<string | undefined>((resolve) => {
      timer = setTimeout(() => resolve(full.sdkOwn()), SEARCH_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  return found;
}
