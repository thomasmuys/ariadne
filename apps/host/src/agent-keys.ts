import type { TaskActor } from '@ariadne/contracts';
import { createHostToken, tokensMatch } from './token.ts';

/**
 * Keys that let one run reach Ariadne's MCP server as itself. The user's
 * own agents use the token in `mcp-token` and get the workspace as it is;
 * every run gets a key of its own, so what its agent changes names the run
 * and the tabs it opens use its identity's browser profile. A key lives in memory only,
 * for as long as the run's agent process, and is never stored.
 */

/** What the MCP server knows about whoever calls it with a run's key. */
export interface AgentCaller {
  /** The run, as task activity names it. */
  actor: TaskActor;
  /** The browser profile its tabs open in; Settings' when left out. */
  browserProfile?: string | undefined;
}

/** Ariadne's MCP server as one run reaches it. */
export interface AgentEndpoint {
  url: string;
  /** Sent as a bearer token; good until `revoke`. */
  token: string;
  revoke(): void;
}

/** Most keys at once: far more runs than can work side by side. */
const MAX_KEYS = 200;

export class AgentKeys {
  readonly #keys = new Map<string, AgentCaller>();
  #url: string | undefined;

  /** The MCP server listens at `url`; undefined once it stops or failed. */
  serving(url: string | undefined): void {
    this.#url = url;
  }

  /**
   * A key for `caller`, with the server's address; undefined while the MCP
   * server is not running, when the run reaches it as the user's agents do.
   */
  issue(caller: AgentCaller): AgentEndpoint | undefined {
    const url = this.#url;
    if (url === undefined) return undefined;
    if (this.#keys.size >= MAX_KEYS) {
      // Far past any real use: a leak. The run browses as Settings says.
      console.warn('[mcp] too many run keys; this run gets none');
      return undefined;
    }
    const token = createHostToken();
    this.#keys.set(token, caller);
    return { url, token, revoke: () => this.#keys.delete(token) };
  }

  /** The caller a key belongs to; undefined for any other token. */
  find(offered: string): AgentCaller | undefined {
    // Compared in constant time, like the MCP token.
    for (const [token, caller] of this.#keys) {
      if (tokensMatch(offered, token)) return caller;
    }
    return undefined;
  }
}
