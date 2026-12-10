import type { AcpAgent } from '../../acp/acp-agents.ts';
import { LineRpcError, type LineRpc } from '../../line-rpc.ts';
import type { HarnessSink, HarnessStart, ToolAnswer } from './harness.ts';
import { record } from './record.ts';

// Opening an ACP agent's session for a run: the handshake, a new or resumed
// session, and the agent's own mode for the run's permission mode. What the
// agent answers comes from another program, so every field is checked.

/** The ACP version Ariadne speaks. */
const PROTOCOL_VERSION = 1;
/** ACP's error for a session the agent cannot start before signing in. */
export const AUTH_REQUIRED = -32000;
/** Longest session id kept from the agent. */
const MAX_SESSION_ID_CHARS = 200;

/** The run cannot go on: the message says why, for the user. */
export class RunEnds extends Error {}

export interface SessionStart {
  rpc: LineRpc;
  agent: AcpAgent;
  params: HarnessStart;
  sink: HarnessSink;
  /** Ariadne's version, which the agent may log. */
  version: string | undefined;
  /** Called with true while the agent replays a loaded session's history. */
  replaying(on: boolean): void;
}

export interface OpenedSession {
  id: string;
  /** Whether the agent plans in a mode of its own, set for this run. */
  agentPlans: boolean;
}

/** Greets the agent, then opens the run's session in the right mode. */
export async function openSession(start: SessionStart): Promise<OpenedSession> {
  const { rpc, agent, sink } = start;
  const init = record(
    await rpc.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      // The agent uses its own file tools and terminal, inside its own
      // permission checks; Ariadne answers only permission requests.
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: {
        name: 'ariadne',
        title: 'Ariadne',
        version: start.version ?? 'dev',
      },
    }),
  );
  if (init['protocolVersion'] !== PROTOCOL_VERSION)
    throw new RunEnds(
      `${agent.name} speaks a version of the Agent Client Protocol Ariadne does not know (${String(init['protocolVersion']).slice(0, 20)}). Update it, or Ariadne, then reply to try again.`,
    );
  const { id, modes } = await newOrResumed(
    start,
    record(init['agentCapabilities']),
  );
  const agentPlans = await setMode(start, id, modes);
  const info = record(init['agentInfo']);
  const version =
    typeof info['version'] === 'string' ? info['version'].slice(0, 40) : '';
  sink.note(
    version ? `${agent.name} ${version} started.` : `${agent.name} started.`,
  );
  return { id, agentPlans };
}

/**
 * Starts the run's session, or resumes the one a reply continues. Answers
 * its id and modes.
 */
async function newOrResumed(
  start: SessionStart,
  capabilities: Record<string, unknown>,
): Promise<{ id: string; modes: Record<string, unknown> }> {
  const { rpc, agent, sink, params } = start;
  const base = { cwd: params.cwd, mcpServers: [] };
  try {
    if (params.resume) {
      const resumed = await resume(start, capabilities, params.resume, base);
      if (resumed) {
        sink.session(params.resume);
        return { id: params.resume, modes: record(resumed['modes']) };
      }
      sink.note(
        `${agent.name} could not resume its session, so this reply starts a new one.`,
      );
    }
    const created = record(await rpc.request('session/new', base));
    const id = created['sessionId'];
    if (typeof id !== 'string' || !id || id.length > MAX_SESSION_ID_CHARS)
      throw new Error('it started no session');
    sink.session(id);
    return { id, modes: record(created['modes']) };
  } catch (error) {
    if (error instanceof LineRpcError && error.code === AUTH_REQUIRED)
      throw new RunEnds(`${agent.name} is not signed in: ${agent.signIn}`);
    throw error;
  }
}

/** Resumes a session the way the agent can; undefined when it cannot. */
async function resume(
  start: SessionStart,
  capabilities: Record<string, unknown>,
  sessionId: string,
  base: { cwd: string; mcpServers: never[] },
): Promise<Record<string, unknown> | undefined> {
  const canResume =
    record(capabilities['sessionCapabilities'])['resume'] !== undefined;
  const canLoad = capabilities['loadSession'] === true;
  if (!canResume && !canLoad) return undefined;
  // Loading replays the history, which the run has already recorded.
  start.replaying(!canResume);
  try {
    return record(
      await start.rpc.request(canResume ? 'session/resume' : 'session/load', {
        sessionId,
        ...base,
      }),
    );
  } catch (error) {
    if (error instanceof LineRpcError && error.code !== AUTH_REQUIRED)
      return undefined;
    throw error;
  } finally {
    start.replaying(false);
  }
}

/**
 * Sets the agent's own mode for the run's permission mode, if it has one.
 * Answers whether the agent now plans in a mode of its own. Ariadne also
 * answers permission requests for the run's mode, but an agent left in a
 * mode that never asks (Gemini CLI's `yolo`, set as its default) would
 * never send one: the run then ends instead.
 */
async function setMode(
  start: SessionStart,
  sessionId: string,
  modes: Record<string, unknown>,
): Promise<boolean> {
  const { agent, sink, params } = start;
  const { permissionMode } = params;
  const available = Array.isArray(modes['availableModes'])
    ? modes['availableModes'].map((mode) => record(mode)['id'])
    : [];
  const pick = (ids: string[]) => ids.find((id) => available.includes(id));
  const current = modes['currentModeId'];
  const wanted = pick(agent.modes[permissionMode]);
  if (wanted !== undefined) {
    if (wanted === current) return permissionMode === 'plan';
    const failed = await switchMode(start, sessionId, wanted);
    if (failed === undefined) return permissionMode === 'plan';
    sink.note(
      `${agent.name} did not switch to its ${wanted} mode (${failed}). Ariadne answers its permission requests for this run's mode instead.`,
    );
  }
  // Not in the run's mode: it must at least be in one that asks.
  if (typeof current !== 'string' || agent.modes.ask.includes(current))
    return false;
  const asking = pick(agent.modes.ask);
  if (
    asking !== undefined &&
    (await switchMode(start, sessionId, asking)) === undefined
  )
    return false;
  throw new RunEnds(
    `${agent.name} works in its ${current.slice(0, 40)} mode, which may not ask before changes, and did not switch out of it. Change its default approval mode, then reply to try again.`,
  );
}

/** Switches the agent's mode; answers why it did not, or undefined. */
async function switchMode(
  { rpc }: SessionStart,
  sessionId: string,
  modeId: string,
): Promise<string | undefined> {
  try {
    await rpc.request('session/set_mode', { sessionId, modeId });
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * ACP's form of the user's answer: the option of the matching kind, once
 * rather than always where the agent offers both, so an answer never
 * changes the agent's own settings. ACP takes no reason with a denial.
 */
export function outcome(
  options: Record<string, unknown>[],
  answer: ToolAnswer,
): { outcome: { outcome: string; optionId?: string } } {
  const kinds = answer.allow
    ? ['allow_once', 'allow_always']
    : ['reject_once', 'reject_always'];
  for (const kind of kinds) {
    const option = options.find((candidate) => candidate['kind'] === kind);
    if (typeof option?.['optionId'] === 'string')
      return { outcome: { outcome: 'selected', optionId: option['optionId'] } };
  }
  return { outcome: { outcome: 'cancelled' } };
}
