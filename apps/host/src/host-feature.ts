import type { HostEvent, RpcMethodName } from '@ariadne/contracts';
import type { WebSocket } from 'ws';
import type { AgentKeys } from './agent-keys.ts';
import type { ModelFactory } from './ai/ai.ts';
import type { WorkspaceDb } from './db/index.ts';
import type { DiagnosticsLog } from './diagnostics/log.ts';
import type { McpOptions } from './mcp.ts';
import type { RpcHandlers } from './rpc.ts';
import type { AskClaudeModels } from './claude-code/claude-models.ts';
import type { RunQuery } from './runs/runs.ts';
import type { Runs } from './runs/tracker.ts';
import type { Workspace } from './workspace.ts';

/** One client connection and what it follows. */
export interface Connection {
  socket: WebSocket;
  /** Pages whose edits this client hears about. */
  watching: Set<string>;
  /** Runs whose events this client follows. */
  watchingRuns: Set<string>;
}

/** Sends `event` to one client, if it is still connected. */
export function sendEvent(connection: Connection, event: HostEvent): void {
  if (connection.socket.readyState === connection.socket.OPEN)
    connection.socket.send(JSON.stringify(event));
}

/** The connected clients, for features to tell about changes. */
export interface Clients {
  /** Sends `event` to every open connection `to` accepts, or to all of them. */
  broadcast(event: HostEvent, to?: (connection: Connection) => boolean): void;
}

/** What tests put in place of the installed Claude Code. */
type ClaudeStandIn =
  | Record<never, never>
  | {
      query: RunQuery;
      findClaudePath: () => Promise<string>;
      askClaudeModels: AskClaudeModels;
    };

/** What every host feature is built from. */
export interface HostContext {
  db: WorkspaceDb;
  /** The stores several features share. */
  workspace: Workspace;
  clients: Clients;
  /** Tracks agent work in progress; an update waits until it is idle. */
  tracker: Runs;
  /** Runs' own keys to the MCP server, for their identity's browser profile. */
  agentKeys: AgentKeys;
  /** Builds AI models; the real providers when left out. */
  aiModel: ModelFactory | undefined;
  claude: ClaudeStandIn;
  /** The folder the workspace file is in; undefined for one in memory. */
  dataFolder: string | undefined;
  /** Stops the host so the app starts it again, as after a restore. */
  restart: () => void;
  /** What went wrong, for the Diagnostics section and agents. */
  diagnostics: DiagnosticsLog;
  /** How long after the host starts linked folders are first read; the default when left out. */
  folderReadDelayMs?: number | undefined;
}

/**
 * A part of the host: its RPC methods, and what it does when a client
 * leaves or the host stops. It tells clients about its own changes.
 */
export interface HostFeature<M extends RpcMethodName = RpcMethodName> {
  handlers: Pick<RpcHandlers<Connection>, M>;
  /** A client went away: drop what it started. */
  disconnect?(connection: Connection): void;
  /** Ends the feature's work before the database closes. */
  close?(): Promise<void>;
  /** What agents get over MCP from this feature, beside the shared stores. */
  agentTools?: AgentTools;
}

/** The parts of the MCP server that features add. */
export type AgentTools = Pick<
  McpOptions,
  | 'browser'
  | 'artifacts'
  | 'mailSubject'
  | 'mail'
  | 'diagnostics'
  | 'projectFiles'
  | 'runSearch'
  | 'needsYou'
  | 'conversationSearch'
  | 'conversationMoves'
  | 'calendars'
  | 'backlinks'
  | 'settings'
  | 'usage'
  | 'memory'
  | 'sharedFiles'
>;

type Intersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never;

/**
 * Every feature's handlers in one object. Typed as the intersection, so
 * `RpcHandlers` still checks that every method has a handler; a method two
 * features both serve is a mistake that throws.
 */
export function collectHandlers<F extends readonly HostFeature<never>[]>(
  features: F,
): Intersection<F[number]['handlers']> {
  const handlers: Record<string, unknown> = {};
  for (const feature of features) {
    for (const [method, handler] of Object.entries(feature.handlers)) {
      if (Object.hasOwn(handlers, method))
        throw new Error(`Two features serve ${method}`);
      handlers[method] = handler;
    }
  }
  return handlers as Intersection<F[number]['handlers']>;
}

/** What every feature adds to the MCP server for agents. */
export function collectAgentTools(
  features: readonly HostFeature<never>[],
): AgentTools {
  const tools: AgentTools = {};
  for (const feature of features) Object.assign(tools, feature.agentTools);
  return tools;
}
