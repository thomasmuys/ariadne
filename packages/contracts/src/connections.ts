import { z } from 'zod';
import { NoParams } from './no-params.ts';
import { RUN_HARNESSES, RunHarness } from './runs.ts';

/**
 * Connections: the routes Ariadne reaches a model through. Each is one
 * signed-in tool on this computer (Claude Code, Codex, Gemini CLI,
 * Antigravity CLI) or the local model server. The same model can come
 * through more than one route, so every model choice names its connection,
 * and the user can give each connection a name of their own.
 *
 * Today every tool has exactly one connection, whose id is the harness's;
 * the local server's is `local`. A stored model choice's `provider` is a
 * connection id.
 */
export const ConnectionId = z.enum([...RunHarness.options, 'local']);
export type ConnectionId = z.infer<typeof ConnectionId>;

/** What a connection is called until the user names it. */
export const CONNECTION_DEFAULT_NAMES: Record<ConnectionId, string> = {
  claude: RUN_HARNESSES.claude.name,
  codex: RUN_HARNESSES.codex.name,
  gemini: RUN_HARNESSES.gemini.name,
  antigravity: RUN_HARNESSES.antigravity.name,
  local: 'Local model server',
};

/** Longest name the user can give a connection, in characters. */
export const MAX_CONNECTION_NAME_CHARS = 60;

/** A name the user typed, on one line; empty puts the default back. */
export const ConnectionName = z
  .string()
  .max(1000)
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(MAX_CONNECTION_NAME_CHARS));

/** The names the user gave connections; one left out has its default. */
export const ConnectionNames = z.partialRecord(
  ConnectionId,
  z.string().min(1).max(MAX_CONNECTION_NAME_CHARS),
);
export type ConnectionNames = z.infer<typeof ConnectionNames>;

/** What a connection is called: the user's name for it, or its default. */
export function connectionName(
  names: ConnectionNames,
  id: ConnectionId,
): string {
  return names[id] ?? CONNECTION_DEFAULT_NAMES[id];
}

/**
 * A model as a picker shows it once chosen, with the route it takes:
 * `Claude Opus 5.5 · Claude Code`.
 */
export function modelWithConnection(model: string, connection: string): string {
  return `${model} · ${connection}`;
}

export const ConnectionMethods = {
  /** The names the user gave connections. */
  'connections.names': {
    params: NoParams,
    result: ConnectionNames,
  },
  /** Names a connection; an empty name puts its default back. */
  'connections.rename': {
    params: z.object({ id: ConnectionId, name: ConnectionName }),
    result: ConnectionNames,
  },
} as const;

/** Events the host pushes about connections. */
export const ConnectionEvents = [
  /** A connection was renamed; carries every name. */
  z.object({
    type: z.literal('event'),
    event: z.literal('connections.changed'),
    data: z.object({ names: ConnectionNames }),
  }),
] as const;
