import { homedir } from 'node:os';
import { acpEnv, type AcpAgent } from './acp-agents.ts';
import {
  findAgent,
  findNode,
  programFor,
  spawnAgent,
  type AgentProgram,
  type SpawnAgent,
} from './acp-program.ts';

/** How ACP agents start: stand-ins in tests. */
export interface AcpStart {
  find?: (agent: AcpAgent) => Promise<AgentProgram | undefined>;
  spawn?: SpawnAgent;
  /** The home folder whose agent settings are read. */
  home?: string;
  /** How long an agent may take to start. */
  openTimeoutMs?: number;
}

/** How the host reaches one of the user's own signed-in ACP agents. */
export interface AcpAccess {
  agent: AcpAgent;
  /** Looked for at each start, so installing the agent needs no restart. */
  find: () => Promise<AgentProgram | undefined>;
  spawn: SpawnAgent;
  /** The host's environment, without API keys. */
  env: Record<string, string | undefined>;
  /** The home folder whose settings the agent reads. */
  home?: string | undefined;
  /** How long the agent may take to start; tests pass less. */
  openTimeoutMs?: number | undefined;
}

/**
 * The installed `agent`, for runs and the assistant alike. Its
 * `pathVariable`, when set, gives the program to start instead of looking
 * for one (end-to-end runs).
 */
export function acpAccess(agent: AcpAgent, start: AcpStart = {}): AcpAccess {
  const { find } = start;
  const given = process.env[agent.pathVariable] || undefined;
  return {
    agent,
    find: find
      ? () => find(agent)
      : given
        ? () => programFor(given, () => findNode())
        : () =>
            findAgent(
              agent.candidates({
                platform: process.platform,
                env: process.env,
                home: homedir(),
              }),
            ),
    spawn: start.spawn ?? spawnAgent,
    env: acpEnv(process.env, agent),
    home: start.home,
    openTimeoutMs: start.openTimeoutMs,
  };
}
