import type { AcpAgent } from '../../acp/acp-agents.ts';
import {
  AUTH_REQUIRED,
  holdConfig,
  initializeAgent,
  modeName,
  outcome as acpOutcome,
  PROTOCOL_VERSION,
} from '../../acp/acp-protocol.ts';
import { sessionModel, useModel } from '../../acp/acp-models.ts';
import { modelName } from '../../usage/counts.ts';
import { LineRpcError, type LineRpc } from '../../line-rpc.ts';
import {
  extraFolders,
  MCP_SERVER_NAME,
  startedNote,
  type HarnessSink,
  type HarnessStart,
  type ToolAnswer,
} from './harness.ts';
import { record } from './record.ts';

// Opening an ACP agent's session for a run: the handshake, a new or resumed
// session, and the agent's own mode for the run's permission mode. What the
// agent answers comes from another program, so every field is checked.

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
  /** The model it says it uses, which its tokens are counted for. */
  model: string | null;
}

/** Greets the agent, then opens the run's session in the right mode. */
export async function openSession(start: SessionStart): Promise<OpenedSession> {
  const { rpc, agent, sink } = start;
  const init = await initializeAgent(rpc, start.version);
  if (init['protocolVersion'] !== PROTOCOL_VERSION)
    throw new RunEnds(
      `${agent.name} speaks a version of the Agent Client Protocol Ariadne does not know (${String(init['protocolVersion']).slice(0, 20)}). Update it, or Ariadne, then reply to try again.`,
    );
  const { id, answer } = await newOrResumed(
    start,
    record(init['agentCapabilities']),
  );
  // The model first: switching it must not undo the mode and settings
  // below. Agents that list no models in the pickers keep their default.
  const model = agent.listsModels ? start.params.model : null;
  if (model !== null) {
    const failed = await useModel(rpc, { id, answer }, model);
    if (failed !== undefined)
      throw new RunEnds(
        `${agent.name} could not switch to ${model}: ${failed}. Start a new run with another model.`,
      );
  }
  const agentPlans = await setMode(start, id, record(answer['modes']));
  const held = await holdConfig(rpc, id, agent.config);
  if (held !== undefined)
    throw new RunEnds(
      `${agent.name} must ask before it acts, but ${held}. Update it or change that setting, then reply to try again.`,
    );
  const info = record(init['agentInfo']);
  const version =
    typeof info['version'] === 'string' ? info['version'].slice(0, 40) : '';
  const used = model ?? sessionModel(answer);
  sink.note(startedNote(agent.name, version, used));
  return { id, agentPlans, model: modelName(used) };
}

/**
 * Starts the run's session, or resumes the one a reply continues. Answers
 * its id and what the agent answered, with its modes and models.
 */
async function newOrResumed(
  start: SessionStart,
  capabilities: Record<string, unknown>,
): Promise<{ id: string; answer: Record<string, unknown> }> {
  const { rpc, agent, sink, params } = start;
  const base = {
    cwd: params.cwd,
    mcpServers: mcpServers(params, capabilities),
    ...additionalDirectories(params, capabilities),
  };
  try {
    if (params.resume) {
      const resumed = await resume(start, capabilities, params.resume, base);
      if (resumed) {
        sink.session(params.resume);
        return { id: params.resume, answer: resumed };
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
    return { id, answer: created };
  } catch (error) {
    if (error instanceof LineRpcError && error.code === AUTH_REQUIRED)
      throw new RunEnds(`${agent.name} is not signed in: ${agent.signIn}`);
    throw error;
  }
}

/** An MCP server over HTTP, as ACP's `session/new` takes it. */
interface AcpMcpServer {
  type: 'http';
  name: string;
  url: string;
  headers: { name: string; value: string }[];
}

/**
 * The run's own key to Ariadne's MCP server, for an agent that takes MCP
 * servers over HTTP; none otherwise, and the agent keeps its own setup.
 */
function mcpServers(
  { mcp }: HarnessStart,
  capabilities: Record<string, unknown>,
): AcpMcpServer[] {
  const http = record(capabilities['mcpCapabilities'])['http'] === true;
  if (!mcp || !http) return [];
  return [
    {
      type: 'http',
      name: MCP_SERVER_NAME,
      url: mcp.url,
      headers: [{ name: 'Authorization', value: `Bearer ${mcp.token}` }],
    },
  ];
}

/**
 * The project's shared folder as an extra root of the session, for an
 * agent that says it takes them (ACP's `additionalDirectories`, stable
 * since June 2026). It goes with every new, loaded and resumed session,
 * since a resume without it drops it. Others only get its path in words.
 */
function additionalDirectories(
  params: HarnessStart,
  capabilities: Record<string, unknown>,
): { additionalDirectories?: string[] } {
  const folders = extraFolders(params);
  const said = record(capabilities['sessionCapabilities'])[
    'additionalDirectories'
  ];
  const takes = said !== undefined && said !== null && said !== false;
  return takes && folders.length > 0 ? { additionalDirectories: folders } : {};
}

/** Resumes a session the way the agent can; undefined when it cannot. */
async function resume(
  start: SessionStart,
  capabilities: Record<string, unknown>,
  sessionId: string,
  base: {
    cwd: string;
    mcpServers: AcpMcpServer[];
    additionalDirectories?: string[];
  },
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
      `${agent.name} did not switch to its ${modeName(wanted)} mode (${failed}). Ariadne answers its permission requests for this run's mode instead.`,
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
    `${agent.name} works in its ${modeName(current)} mode, which may not ask before changes, and did not switch out of it. Change its default approval mode, then reply to try again.`,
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

/** ACP's form of the user's answer to a permission request. */
export function outcome(
  options: Record<string, unknown>[],
  answer: ToolAnswer,
): { outcome: { outcome: string; optionId?: string } } {
  return acpOutcome(options, answer.allow);
}
