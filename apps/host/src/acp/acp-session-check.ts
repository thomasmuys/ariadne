import type { RunModel } from '@ariadne/contracts';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { LineRpc, LineRpcError } from '../line-rpc.ts';
import type { AcpAccess } from './acp-access.ts';
import { sessionModels } from './acp-models.ts';
import type { AgentProgram } from './acp-program.ts';
import { AUTH_REQUIRED, initializeAgent, record } from './acp-protocol.ts';

/**
 * Checks that an ACP agent starts and opens a session on its own sign-in,
 * the way a run starts it, without asking it anything: so it uses none of
 * the subscription. For an agent whose sign-in Ariadne can't read from a
 * file (Antigravity CLI keeps it in the system keychain), this is how
 * Settings tests it.
 */

/** What a check stopped before its end says. */
const STOPPED = 'Ariadne closed before the check ended.';

/** How long the agent may take to start and open a session. */
const OPEN_TIMEOUT_MS = 60_000;

export interface CheckOptions {
  timeoutMs?: number;
  /** Stops the check and the agent, as when the host closes. */
  signal?: AbortSignal | undefined;
}

/** Why the agent did not open a session, in words; undefined when it did. */
export async function checkAcpSession(
  access: AcpAccess,
  options: CheckOptions = {},
): Promise<string | undefined> {
  const opened = await openAcpSession(access, options);
  return typeof opened === 'string' ? opened : undefined;
}

/**
 * The models the agent lists when it opens a session, in its order; none
 * when it lists none or does not open one. Like the check, this asks
 * nothing, so it uses none of the subscription.
 */
export async function listAcpModels(
  access: AcpAccess,
  options: CheckOptions = {},
): Promise<RunModel[]> {
  const opened = await openAcpSession(access, options);
  return typeof opened === 'string' ? [] : sessionModels(opened);
}

/**
 * Opens a session the way a run would, in an empty folder of its own, and
 * stops the agent. Answers what `session/new` answered, or why it did not
 * open one, in words.
 */
async function openAcpSession(
  access: AcpAccess,
  { timeoutMs = OPEN_TIMEOUT_MS, signal }: CheckOptions,
): Promise<string | Record<string, unknown>> {
  const { agent } = access;
  const program = await access.find();
  if (!program) return agent.notInstalled;
  const cwd = await mkdtemp(join(tmpdir(), 'ariadne-acp-check-'));
  try {
    const problem = await agent.signInProblem?.({
      cwd,
      home: access.home ?? homedir(),
      env: { ...access.env, ...agent.extraEnv },
    });
    if (problem) return problem;
    if (signal?.aborted) return STOPPED;
    return await open(access, program, cwd, { timeoutMs, signal });
  } finally {
    // Windows may hold a folder a moment after the program in it exited.
    await rm(cwd, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }).catch(() => {});
  }
}

async function open(
  { agent, spawn, env }: AcpAccess,
  program: AgentProgram,
  cwd: string,
  {
    timeoutMs,
    signal,
  }: Required<Pick<CheckOptions, 'timeoutMs'>> & CheckOptions,
): Promise<string | Record<string, unknown>> {
  const channel = spawn(
    { command: program.command, args: [...program.args, ...agent.args] },
    { cwd, env: { ...env, ...agent.extraEnv } },
  );
  const rpc = new LineRpc(
    channel,
    {
      notification: () => {},
      request: () => Promise.reject(new Error('Not supported by the check')),
      broken: () => channel.kill(),
    },
    { name: agent.name, jsonrpc: true },
  );
  let timer: NodeJS.Timeout | undefined;
  let stop = () => {};
  try {
    return await Promise.race([
      (async () => {
        await initializeAgent(rpc);
        const session = record(
          await rpc.request('session/new', { cwd, mcpServers: [] }),
        );
        return typeof session['sessionId'] === 'string'
          ? session
          : `${agent.name} did not open a session.`;
      })(),
      channel.exited.then(
        ({ code }) =>
          `${agent.name} stopped${code === null ? '' : ` with code ${code}`} before it opened a session.`,
      ),
      new Promise<string>((resolve) => {
        timer = setTimeout(
          () =>
            resolve(
              `${agent.name} did not open a session in time. It may be waiting for a sign-in: ${agent.signIn}`,
            ),
          timeoutMs,
        );
      }),
      new Promise<string>((resolve) => {
        stop = () => resolve(STOPPED);
        signal?.addEventListener('abort', stop, { once: true });
      }),
    ]);
  } catch (error) {
    if (error instanceof LineRpcError && error.code === AUTH_REQUIRED)
      return `${agent.name} is not signed in: ${agent.signIn}`;
    return `${agent.name} could not open a session: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    channel.kill();
  }
}
