import {
  isAddedConnection,
  RUN_HARNESSES,
  SIGN_IN_FOLDER_VARIABLES,
  type AddedConnection,
  type FolderHarness,
} from '@ariadne/contracts';

/**
 * How an added connection keeps its tool's sign-in apart: the tool starts
 * with its sign-in folder variable pointed at the connection's folder, in
 * that process's environment only, so two connections of one tool can work
 * at the same time. Nothing global changes and no token is read.
 */

/** A process environment; an undefined value leaves that variable out. */
export type Env = Record<string, string | undefined>;

/**
 * Variables the host may have inherited that would point an added
 * connection's tool somewhere else:
 * - each tool's sign-in folder variable;
 * - `CLAUDE_SECURESTORAGE_CONFIG_DIR`, which names the folder Claude Code
 *   keys its macOS Keychain entry to (otherwise the sign-in folder's);
 * - `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`), which Claude Code
 *   prefers over the sign-in in its folder;
 * - `GEMINI_FORCE_ENCRYPTED_FILE_STORAGE`, with which Gemini CLI keeps its
 *   login in one system keychain entry for every folder, instead of in
 *   the folder (checked on Gemini CLI 0.73, see DECISIONS.md).
 */
const LEFT_OUT = [
  ...Object.values(SIGN_IN_FOLDER_VARIABLES),
  'CLAUDE_SECURESTORAGE_CONFIG_DIR',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'GEMINI_FORCE_ENCRYPTED_FILE_STORAGE',
];

/**
 * What an added connection sets over its tool's environment: its sign-in
 * folder, with every inherited variable that could point elsewhere left
 * out. Spread it last: `{ ...env, ...overlay }`.
 */
export function signInFolderEnv(harness: FolderHarness, folder: string): Env {
  const env: Env = {};
  for (const name of LEFT_OUT) env[name] = undefined;
  env[SIGN_IN_FOLDER_VARIABLES[harness]] = folder;
  return env;
}

/** Finds a connection the user added; undefined once it is removed. */
export interface ConnectionFinder {
  find(id: string): AddedConnection | undefined;
}

/**
 * What a run or reply on `connection` sets over its tool's environment:
 * nothing on a tool's default connection (null or left out); undefined
 * once an added one is removed, which nothing may fall back from.
 */
export function connectionEnv(
  connections: ConnectionFinder,
  connection: string | null | undefined,
): Env | undefined {
  if (connection == null || !isAddedConnection(connection)) return {};
  const found = connections.find(connection);
  return found && signInFolderEnv(found.harness, found.folder);
}

/** The commands that sign each tool in and out, in a terminal. */
const SIGN_OUT: Record<FolderHarness, string | undefined> = {
  claude: 'claude auth logout',
  codex: 'codex logout',
  // Gemini CLI has no command for it; its login is a file in the folder.
  gemini: undefined,
};

/**
 * A command for the user's terminal that runs `command` with the
 * connection's sign-in folder set: POSIX shells on macOS and Linux,
 * PowerShell (Windows Terminal's default) on Windows, where the variable is
 * cleared again so a later plain command in that terminal is not affected.
 */
export function inFolder(
  harness: FolderHarness,
  folder: string,
  command: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const variable = SIGN_IN_FOLDER_VARIABLES[harness];
  return platform === 'win32'
    ? `$env:${variable}='${folder.replaceAll("'", "''")}'; ${command}; Remove-Item Env:${variable}`
    : `${variable}='${folder.replaceAll("'", `'\\''`)}' ${command}`;
}

/** The sign-in command for an added connection's folder. */
export function signInCommand(
  harness: FolderHarness,
  folder: string,
  platform?: NodeJS.Platform,
): string {
  return inFolder(harness, folder, RUN_HARNESSES[harness].signIn, platform);
}

/** The program and arguments that sign a tool out, if it has them. */
export function signOutArgs(harness: FolderHarness): string[] | undefined {
  return SIGN_OUT[harness]?.split(' ');
}
