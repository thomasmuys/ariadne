import type { LineRpc } from '../line-rpc.ts';

// What runs and the assistant say to an ACP agent the same way.

/** The ACP version Ariadne speaks. */
export const PROTOCOL_VERSION = 1;
/** ACP's error for a session the agent cannot start before signing in. */
export const AUTH_REQUIRED = -32000;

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

/**
 * Holds the session settings `wanted` names (ACP config options) at their
 * values. `options` is what the agent said the session's settings are,
 * when opening it; a setting it does not list is set anyway, since a
 * resumed session may list none. Answers why one could not be set, in
 * words, or undefined.
 */
export async function holdConfig(
  rpc: LineRpc,
  sessionId: string,
  options: unknown,
  wanted: Record<string, string> | undefined,
): Promise<string | undefined> {
  const listed = Array.isArray(options) ? options.map(record) : [];
  for (const [configId, value] of Object.entries(wanted ?? {})) {
    const current = listed.find((candidate) => candidate['id'] === configId)?.[
      'currentValue'
    ];
    if (current === value) continue;
    try {
      await rpc.request('session/set_config_option', {
        sessionId,
        configId,
        value,
      });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      const was =
        typeof current === 'string' ? current.slice(0, 40) : 'unknown';
      return `its ${configId} setting stayed ${was} (${why.slice(0, 200)})`;
    }
  }
  return undefined;
}
