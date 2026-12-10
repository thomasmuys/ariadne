import type { InstallTool } from '@ariadne/contracts';
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, win32 } from 'node:path';
import { findNode } from '../acp/acp-program.ts';
import { runnableFile } from '../installed-program.ts';
import type { InstallProbe, Npm } from './install-plan.ts';

/**
 * The real computer, as `planInstall` sees it. `installed` comes from the
 * same lookups Settings' check uses, so both agree on what is installed.
 */

/** Longest `npm prefix -g` may take: planning must answer within the app's 10 s. */
const NPM_TIMEOUT_MS = 5_000;

export function computerProbe(
  find: (tool: InstallTool) => Promise<string | undefined>,
  env: Record<string, string | undefined>,
): InstallProbe {
  return {
    platform: process.platform,
    env,
    home: homedir(),
    firstRunnable: async (candidates) => {
      for (const candidate of candidates)
        if ((await runnableFile(candidate)) !== undefined) return candidate;
      return undefined;
    },
    installed: async (tool) => {
      const path = await find(tool);
      return path === undefined ? undefined : realpath(path).catch(() => path);
    },
    npm: () => findNpm(env),
    writable,
  };
}

/** npm beside the `node` Ariadne finds, and its global folder. */
async function findNpm(
  env: Record<string, string | undefined>,
): Promise<Npm | undefined> {
  const node = await findNode();
  if (!node) return undefined;
  const nodeFolder = dirname(node);
  // npm's `npm.cmd` needs a shell on Windows; its script needs only node.
  const start =
    process.platform === 'win32'
      ? await scriptStart(
          node,
          win32.join(nodeFolder, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        )
      : (await runnableFile(join(nodeFolder, 'npm'))) !== undefined
        ? { command: join(nodeFolder, 'npm'), args: [] }
        : undefined;
  if (!start) return undefined;
  const prefix = await npmPrefix(start, nodeFolder, env);
  return prefix ? { ...start, nodeFolder, prefix } : undefined;
}

async function scriptStart(
  node: string,
  script: string,
): Promise<{ command: string; args: string[] } | undefined> {
  try {
    return (await stat(script)).isFile()
      ? { command: node, args: [script] }
      : undefined;
  } catch {
    return undefined;
  }
}

/** `npm prefix -g`: where npm puts global packages, as the user set it up. */
function npmPrefix(
  { command, args }: { command: string; args: string[] },
  nodeFolder: string,
  env: Record<string, string | undefined>,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      command,
      [...args, 'prefix', '-g'],
      {
        env: withPathFirst(env, [nodeFolder]),
        timeout: NPM_TIMEOUT_MS,
        maxBuffer: 64 * 1024,
        windowsHide: true,
      },
      (error, stdout) => {
        const line = String(stdout).trim().split(/\r?\n/).pop()?.trim();
        resolve(!error && line && isAbsolute(line) ? line : undefined);
      },
    );
  });
}

/**
 * Whether this user may write in `path`: the folder itself, or the
 * nearest one above it that exists, since npm makes the rest.
 */
async function writable(path: string): Promise<boolean> {
  let folder = path;
  for (;;) {
    try {
      await access(folder, constants.W_OK);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false;
    }
    const up = dirname(folder);
    if (up === folder) return false;
    folder = up;
  }
}

/** `env` with `folders` in front of its PATH, however the platform spells it. */
export function withPathFirst(
  env: Record<string, string | undefined>,
  folders: readonly string[],
): Record<string, string | undefined> {
  if (folders.length === 0) return env;
  const key =
    Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
  const sep = process.platform === 'win32' ? ';' : ':';
  const rest = env[key];
  return {
    ...env,
    [key]: [...folders, ...(rest ? [rest] : [])].join(sep),
  };
}
