import { LineRpcError, type LineRpc } from '../line-rpc.ts';

// What runs and the assistant say to an ACP agent the same way.

/** The ACP version Ariadne speaks. */
export const PROTOCOL_VERSION = 1;
/** ACP's error for a session the agent cannot start before signing in. */
export const AUTH_REQUIRED = -32000;

/** Whether the agent refused a request because it is not signed in. */
export function isAuthRequired(error: unknown): boolean {
  return error instanceof LineRpcError && error.code === AUTH_REQUIRED;
}

/**
 * Greets the agent and answers what it says it can do. The agent uses its
 * own file tools and terminal, if any; Ariadne offers neither.
 */
export async function initializeAgent(
  rpc: LineRpc,
  version = 'dev',
): Promise<Record<string, unknown>> {
  return record(
    await rpc.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: 'ariadne', title: 'Ariadne', version },
    }),
  );
}

/**
 * ACP's form of an answer to a permission request: the option of the
 * matching kind, once rather than always where the agent offers both, so
 * an answer never changes the agent's own settings. ACP takes no reason
 * with a denial.
 */
export function outcome(
  options: Record<string, unknown>[],
  allow: boolean,
): { outcome: { outcome: string; optionId?: string } } {
  const kinds = allow
    ? ['allow_once', 'allow_always']
    : ['reject_once', 'reject_always'];
  for (const kind of kinds) {
    const option = options.find((candidate) => candidate['kind'] === kind);
    if (typeof option?.['optionId'] === 'string')
      return { outcome: { outcome: 'selected', optionId: option['optionId'] } };
  }
  return { outcome: { outcome: 'cancelled' } };
}

/** An object's fields, or none: what an agent sends is checked field by field. */
export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * A mode id as words can name it: the part after `#` for agents whose ids
 * are links (Copilot CLI's `…/session-modes#autopilot`), cut short.
 */
export function modeName(id: string): string {
  return id.slice(id.lastIndexOf('#') + 1).slice(0, 40);
}

/** JSON-RPC's error for a method the agent does not have. */
export const METHOD_NOT_FOUND = -32601;

/** A setting's value in a list of ACP config options, if listed. */
function valueIn(options: unknown, configId: string): unknown {
  const listed = Array.isArray(options) ? options.map(record) : [];
  return listed.find((option) => option['id'] === configId)?.['currentValue'];
}

/**
 * Sets the session settings `wanted` names (ACP config options) to their
 * values, every time: a mode switched before may have changed them. A
 * setting the agent's answer still lists with another value counts as not
 * set. Answers why one could not be set, in words, or undefined.
 */
export async function holdConfig(
  rpc: LineRpc,
  sessionId: string,
  wanted: Record<string, string> | undefined,
): Promise<string | undefined> {
  for (const [configId, value] of Object.entries(wanted ?? {})) {
    let answer: unknown;
    try {
      answer = await rpc.request('session/set_config_option', {
        sessionId,
        configId,
        value,
      });
    } catch (error) {
      if (error instanceof LineRpcError && error.code === METHOD_NOT_FOUND)
        return `it cannot change its ${configId} setting`;
      const why = error instanceof Error ? error.message : String(error);
      return `its ${configId} setting did not change (${why.slice(0, 200)})`;
    }
    const now = valueIn(record(answer)['configOptions'], configId);
    if (now !== undefined && now !== value)
      return `its ${configId} setting stayed ${typeof now === 'string' ? now.slice(0, 40) : 'unknown'}`;
  }
  return undefined;
}
