import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import {
  findFirst,
  joinFor,
  onPath,
  runnableFile,
  type ProgramSearch,
} from '../installed-program.ts';

/**
 * Finding the Claude Code program a run starts. Runs use the user's own
 * installed `claude`, signed in with `claude auth login`, so they count
 * against their Claude subscription. Ariadne never ships or signs in to
 * Claude Code itself; the Agent SDK's own copy is only there in development.
 */

/** Where to look, and how. Tests pass their own. */
export interface ClaudeSearch extends ProgramSearch {
  /** True when `path` is a file this process may run. */
  runnable: (path: string) => Promise<boolean>;
  /** The Agent SDK's own Claude Code, when it is installed next to it. */
  sdkOwn: () => string | undefined;
}

/** What a run says when no Claude Code is found. */
export const NO_CLAUDE_TEXT =
  'Claude Code is not installed on this computer. Install it (https://code.claude.com/docs/en/setup), sign in once with `claude auth login` in a terminal, then reply to try again.';

async function runnable(path: string): Promise<boolean> {
  const real = await runnableFile(path);
  // Old npm installs link `claude` to a Node script, which needs a `node`
  // that an app's short PATH may lack: only the native program will do.
  return real !== undefined && !/\.[cm]?js$/i.test(real);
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
export function claudeCandidates(search: ProgramSearch): string[] {
  const { platform, env, home } = search;
  const windows = platform === 'win32';
  const exe = windows ? 'claude.exe' : 'claude';
  const joinPath = joinFor(platform);
  const candidates = onPath(search, 'claude');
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
export function findClaude(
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
  return findFirst(
    claudeCandidates(full),
    async (candidate) =>
      (await full.runnable(candidate)) ? candidate : undefined,
    full.sdkOwn,
  );
}
