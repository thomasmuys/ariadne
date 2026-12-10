import { open } from 'node:fs/promises';
import {
  spawnLines,
  type LineChannel,
  type SpawnOptions,
} from '../line-rpc.ts';
import {
  findFirst,
  joinFor,
  onPath,
  runnableFile,
  type ProgramSearch,
} from '../installed-program.ts';

/**
 * Finding the ACP agent program a run starts, such as Gemini CLI. Runs use
 * the user's own installed agent on its own sign-in. Agents installed with
 * npm are Node scripts, which need a `node` that an app's short PATH may
 * lack, so Ariadne finds one and starts the script with it.
 */

/** A program to start, with the arguments that come before the agent's own. */
export interface AgentProgram {
  command: string;
  args: string[];
}

/** Starts an agent program as an ACP agent. Tests pass a stand-in. */
export type SpawnAgent = (
  program: AgentProgram,
  options: SpawnOptions,
) => LineChannel;

export const spawnAgent: SpawnAgent = ({ command, args }, options) =>
  spawnLines(command, args, options);

/** Places a `node` can be, best first. */
export function nodeCandidates(search: ProgramSearch): string[] {
  const { platform, env } = search;
  const joinPath = joinFor(platform);
  const candidates = onPath(search, 'node');
  if (platform === 'win32') {
    const programFiles = env['ProgramFiles'] ?? env['PROGRAMFILES'];
    if (programFiles)
      candidates.push(joinPath(programFiles, 'nodejs', 'node.exe'));
  } else if (platform === 'darwin') {
    candidates.push('/opt/homebrew/bin/node', '/usr/local/bin/node');
  } else {
    candidates.push('/usr/local/bin/node', '/usr/bin/node');
  }
  return [...new Set(candidates)];
}

/** How much of a file is read to see whether it is a Node script. */
const HEAD_BYTES = 256;

/**
 * Whether a file is a Node script: a `.js` file, or one whose `#!` line
 * names `node`.
 */
export async function isNodeScript(path: string): Promise<boolean> {
  if (/\.[cm]?js$/i.test(path)) return true;
  let file;
  try {
    file = await open(path, 'r');
    const { buffer, bytesRead } = await file.read({
      buffer: Buffer.alloc(HEAD_BYTES),
      position: 0,
    });
    const head = buffer.subarray(0, bytesRead).toString('utf8');
    if (!head.startsWith('#!')) return false;
    const end = head.indexOf('\n');
    return /\bnode\b/.test(end < 0 ? head : head.slice(0, end));
  } catch {
    return false;
  } finally {
    await file?.close();
  }
}

/**
 * The program to start for a candidate: the program itself, or a Node
 * script with the `node` that `findNode` gives. Undefined when it is no
 * runnable file, or a script with no `node` to run it.
 */
export async function programFor(
  candidate: string,
  findNode: () => Promise<string | undefined>,
): Promise<AgentProgram | undefined> {
  const real = await runnableFile(candidate);
  if (real === undefined) return undefined;
  if (!(await isNodeScript(real))) return { command: candidate, args: [] };
  const node = await findNode();
  return node === undefined ? undefined : { command: node, args: [real] };
}

/** The `node` to run scripts with, or undefined when there is none. */
export function findNode(
  search: Partial<ProgramSearch> = {},
): Promise<string | undefined> {
  const full = {
    platform: process.platform,
    env: process.env,
    home: '',
    ...search,
  };
  return findFirst(nodeCandidates(full), runnableFile);
}

/** The first candidate that is a program to start, or undefined. */
export function findAgent(
  candidates: string[],
  resolve: (candidate: string) => Promise<AgentProgram | undefined> = (
    candidate,
  ) => programFor(candidate, () => findNode()),
): Promise<AgentProgram | undefined> {
  return findFirst(candidates, resolve);
}
