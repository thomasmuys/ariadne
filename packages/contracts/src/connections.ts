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

/** Longest text a connection check reports in one field. */
export const MAX_CONNECTION_TEXT_CHARS = 1000;
/** Longest version and account a connection check reports. */
export const MAX_VERSION_CHARS = 100;
export const MAX_ACCOUNT_CHARS = 200;

const CheckText = z.string().max(MAX_CONNECTION_TEXT_CHARS);

/**
 * A step that fixes a problem a connection check found:
 * - `install`: the tool's install page, opened in the browser.
 * - `command`: a command to run in a terminal (sign in, sign out, update),
 *   which Settings offers to copy.
 */
export const ConnectionFix = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('install'),
    url: z.url({ protocol: /^https$/ }),
  }),
  z.object({
    kind: z.literal('command'),
    command: z.string().min(1).max(200),
    /** What the command does, such as `Sign in`. */
    label: z.string().min(1).max(60),
  }),
]);
export type ConnectionFix = z.infer<typeof ConnectionFix>;

/**
 * How a connection is set up on this computer, as far as the host can tell
 * without asking a model anything (so it costs no usage):
 * - `found`: where the program is (the local server: its address); null
 *   when it is not installed.
 * - `version`: what the program says its version is.
 * - `signedIn`: whether it is signed in to the user's own subscription;
 *   null when it can't be told without a test, or there is nothing to sign
 *   in to (the local server).
 * - `account`: who it is signed in as, or the plan, where the tool says so.
 * - `problem`: what stops it from working, in words for the user.
 * - `fixes`: what the user can do about that problem.
 */
export const ConnectionStatus = z.object({
  id: ConnectionId,
  found: CheckText.nullable(),
  version: z.string().max(MAX_VERSION_CHARS).nullable(),
  signedIn: z.boolean().nullable(),
  account: z.string().max(MAX_ACCOUNT_CHARS).nullable(),
  problem: CheckText.nullable(),
  fixes: z.array(ConnectionFix).max(4),
});
export type ConnectionStatus = z.infer<typeof ConnectionStatus>;

/**
 * What a live test found: whether the tool answered a one-word question
 * the way the assistant asks it, what it said or why not, and how long it
 * took. `asked` is false for a tool the assistant doesn't use yet
 * (Antigravity CLI): its test only starts it and opens a session.
 */
export const ConnectionTest = z.object({
  ok: z.boolean(),
  asked: z.boolean(),
  text: CheckText,
  ms: z.number().int().nonnegative(),
});
export type ConnectionTest = z.infer<typeof ConnectionTest>;

export const ConnectionMethods = {
  /**
   * How every connection is set up: installed, version, sign-in, account.
   * Starts each tool briefly, but asks no model anything.
   */
  'connections.status': {
    params: NoParams,
    result: z.array(ConnectionStatus),
  },
  /**
   * Asks one connection a one-word question, the way the assistant would,
   * so it uses a little of the subscription; Antigravity CLI only opens a
   * session.
   */
  'connections.test': {
    params: z.object({ id: ConnectionId }),
    result: ConnectionTest,
  },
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
