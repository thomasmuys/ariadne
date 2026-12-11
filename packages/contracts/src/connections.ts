import { z } from 'zod';
import { NoParams } from './no-params.ts';
import {
  AddedConnectionId,
  ConnectionId,
  connectionHarness,
  DefaultConnectionId,
  FolderHarness,
  isAddedConnection,
} from './connection-ids.ts';
import { FolderPath } from './projects.ts';
import { RUN_HARNESSES } from './runs.ts';
import { InstallAction, InstallTool } from './tool-install.ts';

/**
 * Connections: the routes Ariadne reaches a model through. Each is one
 * signed-in tool on this computer (Claude Code, Codex, Gemini CLI,
 * Antigravity CLI, Copilot CLI) or the local model server. The same model can come
 * through more than one route, so every model choice names its connection,
 * and the user can give each connection a name of their own.
 *
 * Every tool has a **default connection**, whose id is the harness's and
 * which uses the tool's own sign-in folder; the local server's is `local`.
 * Claude Code, Codex and Gemini CLI can have **added connections** too, each
 * with a sign-in folder of its own, so two accounts of the same tool work
 * side by side. Antigravity CLI keeps one Google login per computer, and
 * Copilot CLI keeps its GitHub sign-in in the system keychain, so each
 * stays at one.
 */
/** What a connection is called until the user names it. */
export const CONNECTION_DEFAULT_NAMES: Record<DefaultConnectionId, string> = {
  claude: RUN_HARNESSES.claude.name,
  codex: RUN_HARNESSES.codex.name,
  gemini: RUN_HARNESSES.gemini.name,
  antigravity: RUN_HARNESSES.antigravity.name,
  copilot: RUN_HARNESSES.copilot.name,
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

/**
 * The names the user gave default connections; one left out has its
 * default. Added connections carry their own.
 */
export const ConnectionNames = z.partialRecord(
  DefaultConnectionId,
  z.string().min(1).max(MAX_CONNECTION_NAME_CHARS),
);
export type ConnectionNames = z.infer<typeof ConnectionNames>;

/**
 * A connection the user added: a tool, a name and its sign-in folder.
 * `own` is true for a folder Ariadne made in its data folder (removing the
 * connection deletes it); false for one the user pointed at, which Ariadne
 * never deletes. Ariadne keeps no token: the tool keeps its sign-in there.
 */
export const AddedConnection = z.object({
  id: AddedConnectionId,
  harness: FolderHarness,
  name: z.string().min(1).max(MAX_CONNECTION_NAME_CHARS),
  folder: FolderPath,
  own: z.boolean(),
});
export type AddedConnection = z.infer<typeof AddedConnection>;

/** Most connections the user can add. */
export const MAX_ADDED_CONNECTIONS = 20;

/** Every connection's name, and the connections the user added. */
export const ConnectionSetup = z.object({
  names: ConnectionNames,
  added: z.array(AddedConnection).max(MAX_ADDED_CONNECTIONS),
});
export type ConnectionSetup = z.infer<typeof ConnectionSetup>;

/**
 * What a connection is called: the user's name for it, or its default. An
 * added connection that is gone is called after its tool.
 */
export function connectionName(
  setup: ConnectionSetup,
  id: ConnectionId,
): string {
  if (!isAddedConnection(id))
    return setup.names[id] ?? CONNECTION_DEFAULT_NAMES[id];
  return (
    setup.added.find((connection) => connection.id === id)?.name ??
    `${CONNECTION_DEFAULT_NAMES[connectionHarness(id)]} (removed)`
  );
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
 * - `run`: installing or updating the tool, which Ariadne can do itself
 *   (`connections.install`); `version` is the newest one, where known.
 * - `signIn`, `signOut`: signing the connection in or out, which Ariadne
 *   does itself by running the tool's own command (`connections.signIn`,
 *   `connections.signOut`); `command` is the same step for a terminal.
 */
export const ConnectionFix = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('install'),
    url: z.url({ protocol: /^https$/ }),
  }),
  z.object({
    kind: z.literal('command'),
    /** Long enough for a sign-in folder's path in front of the command. */
    command: z.string().min(1).max(17_000),
    /** What the command does, such as `Sign in`. */
    label: z.string().min(1).max(60),
  }),
  z.object({
    kind: z.literal('run'),
    tool: InstallTool,
    action: InstallAction,
    version: z.string().max(100).nullable(),
  }),
  z.object({
    kind: z.literal('signIn'),
    command: z.string().min(1).max(17_000),
  }),
  z.object({
    kind: z.literal('signOut'),
    command: z.string().min(1).max(17_000),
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
 * - `warning`: what will stop it soon (its sign-in ends in a few days),
 *   while it still works.
 * - `fixes`: what the user can do about that problem or warning, and
 *   Sign out for a connection Ariadne can sign out.
 */
export const ConnectionStatus = z.object({
  id: ConnectionId,
  found: CheckText.nullable(),
  version: z.string().max(MAX_VERSION_CHARS).nullable(),
  signedIn: z.boolean().nullable(),
  account: z.string().max(MAX_ACCOUNT_CHARS).nullable(),
  problem: CheckText.nullable(),
  warning: CheckText.nullable().optional(),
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

/**
 * The tools Ariadne can sign in and out itself: their own sign-in opens the
 * browser and waits for it, with no terminal (`claude auth login`, `codex
 * login`). Gemini CLI and Antigravity CLI sign in only inside their own
 * terminal screen, and Copilot CLI's sign-in can't be checked without a
 * test, so those keep a command to copy.
 */
export const SIGN_IN_HERE: readonly DefaultConnectionId[] = ['claude', 'codex'];

/** Whether Ariadne can sign connection `id` in and out itself. */
export function signsInHere(id: ConnectionId): boolean {
  return SIGN_IN_HERE.includes(connectionHarness(id));
}

/** Longest sign-in page address and output a sign-in reports. */
export const MAX_SIGN_IN_URL_CHARS = 4000;
export const MAX_SIGN_IN_TEXT_CHARS = 4000;
/** Longest code the user can paste from the sign-in page. */
export const MAX_SIGN_IN_CODE_CHARS = 2000;

/**
 * A sign-in Ariadne runs for a connection, with the tool's own command:
 * - `state`: `waiting` while the tool waits for the user to finish in the
 *   browser; `done` once it signed in; `failed` when it ended otherwise;
 *   `stopped` when the user or Ariadne stopped it.
 * - `url`: the sign-in page the tool printed, for when the browser did not
 *   open by itself; null until it prints one.
 * - `text`: the end of what the tool printed, without terminal codes, so
 *   a one-time code or why it failed shows.
 * - `takesCode`: whether the tool takes a code the sign-in page shows
 *   (Claude Code does, when its page can't reach it by itself).
 */
export const SignIn = z.object({
  id: ConnectionId,
  state: z.enum(['waiting', 'done', 'failed', 'stopped']),
  url: z
    .url({ protocol: /^https$/ })
    .max(MAX_SIGN_IN_URL_CHARS)
    .nullable(),
  text: z.string().max(MAX_SIGN_IN_TEXT_CHARS),
  takesCode: z.boolean(),
});
export type SignIn = z.infer<typeof SignIn>;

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
  /** Every connection's name, and the connections the user added. */
  'connections.list': {
    params: NoParams,
    result: ConnectionSetup,
  },
  /**
   * Names a connection; an empty name puts a default connection's own name
   * back (an added one must keep a name).
   */
  'connections.rename': {
    params: z.object({ id: ConnectionId, name: ConnectionName }),
    result: ConnectionSetup,
  },
  /**
   * Adds a connection for `harness`. Without `folder`, Ariadne makes a
   * sign-in folder of its own for it, readable by the user only; with one,
   * it uses that folder (which must exist), such as `~/.claude-work`.
   */
  'connections.add': {
    params: z.object({
      harness: FolderHarness,
      name: ConnectionName.pipe(z.string().min(1, 'Give it a name')),
      folder: FolderPath.optional(),
    }),
    result: ConnectionSetup,
  },
  /**
   * Removes an added connection. Refused while a run that uses it is
   * working, waiting or queued. A folder Ariadne made is signed out of and
   * deleted; a folder the user pointed at stays as it is.
   */
  'connections.remove': {
    params: z.object({ id: AddedConnectionId }),
    result: ConnectionSetup,
  },
  /**
   * Starts the tool's own browser sign-in for a connection Ariadne can sign
   * in (`signsInHere`), with that connection's sign-in folder, and answers
   * at once; how it goes comes as `connections.signIn` events, since it
   * waits for the user. A sign-in already running for it is answered as it
   * stands. Never with an API key.
   */
  'connections.signIn': {
    params: z.object({ id: ConnectionId }),
    result: SignIn,
  },
  /** Passes a code the sign-in page showed on to a running sign-in. */
  'connections.signInCode': {
    params: z.object({
      id: ConnectionId,
      // One line: it goes to the tool's input as it is.
      code: z
        .string()
        .trim()
        .min(1)
        .max(MAX_SIGN_IN_CODE_CHARS)
        // eslint-disable-next-line no-control-regex -- refuses control characters
        .regex(/^[^\x00-\x1f\x7f]+$/, 'Paste the code on one line.'),
    }),
    result: z.null(),
  },
  /** Stops a running sign-in; nothing when none runs. */
  'connections.signInStop': {
    params: z.object({ id: ConnectionId }),
    result: z.null(),
  },
  /**
   * Signs a connection out with the tool's own command. Refused while a
   * run on it is working, waiting or queued.
   */
  'connections.signOut': {
    params: z.object({ id: ConnectionId }),
    result: z.null(),
  },
} as const;

/** Events the host pushes about connections. */
export const ConnectionEvents = [
  /** A connection was added, renamed or removed; carries them all. */
  z.object({
    type: z.literal('event'),
    event: z.literal('connections.changed'),
    data: ConnectionSetup,
  }),
  /** A sign-in Ariadne runs moved on: a page to open, output, its end. */
  z.object({
    type: z.literal('event'),
    event: z.literal('connections.signIn'),
    data: SignIn,
  }),
] as const;
