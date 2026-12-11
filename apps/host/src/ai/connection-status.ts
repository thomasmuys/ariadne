import {
  CONNECTION_DEFAULT_NAMES,
  DefaultConnectionId,
  InstallTool,
  MAX_ACCOUNT_CHARS,
  MAX_CONNECTION_TEXT_CHARS,
  MAX_VERSION_CHARS,
  RUN_HARNESSES,
  signsInHere,
  type AddedConnection,
  type ConnectionFix,
  type ConnectionId,
  type ConnectionStatus,
  type LocalServer,
} from '@ariadne/contracts';
import { homedir, tmpdir } from 'node:os';
import type { AcpAccess } from '../acp/acp-access.ts';
import type { AcpHarnessId } from '../acp/acp-agents.ts';
import { geminiAccount } from '../acp/gemini-settings.ts';
import { accountPart } from '../account-text.ts';
import { claudeAuth } from '../claude-code/claude-sign-in.ts';
import { readCodexSignIn } from '../codex/codex-account.ts';
import { codexSignInProblem, type CodexAccess } from '../codex/codex.ts';
import { programVersion } from '../installed-program.ts';
import { isNewer, type LatestVersion } from '../tool-install/latest-version.ts';
import { inFolder, signInFolderEnv, type Env } from './sign-in-folder.ts';

/**
 * How each connection is set up on this computer, for Settings › AI: is
 * the tool installed and where, its version, whether it is signed in to
 * the user's subscription and as whom, and what to do about a problem.
 * Every check reads what the tool keeps on disk or asks it without a
 * model, so none uses the subscription; each has a time limit.
 */

/** Where each tool is installed from. */
const INSTALL_PAGES: Record<DefaultConnectionId, string> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  gemini: 'https://geminicli.com',
  antigravity: 'https://antigravity.google/docs/cli/install',
  copilot:
    'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli',
  local: 'https://ollama.com/download',
};

/** How each tool updates itself, where it has a command for that. */
const UPDATE_COMMANDS: Partial<Record<DefaultConnectionId, string>> = {
  claude: 'claude update',
  codex: 'npm install -g @openai/codex@latest',
  gemini: 'npm install -g @google/gemini-cli@latest',
  copilot: 'copilot update',
};

/**
 * Longest one connection's check may take, all its parts together. Work it
 * gives up on still ends by its own limit (15 seconds for each program it
 * starts), so a check that keeps failing leaves nothing running for long.
 */
const CHECK_TIMEOUT_MS = 30_000;

/** How the host reaches each tool: the real ones, or stand-ins in tests. */
export interface ConnectionAccess {
  claude: {
    claudePath: () => Promise<string | undefined>;
    env: Record<string, string | undefined>;
  };
  codex: CodexAccess;
  acp: Record<AcpHarnessId, AcpAccess>;
  local: { server(): Promise<LocalServer> };
  /**
   * The newest version of each tool Ariadne can install, so a row offers
   * to update; left out, no update is offered.
   */
  latest?: LatestVersion;
  /** The home folder whose tool settings are read. */
  home?: string;
  timeoutMs?: number;
  /** The time a sign-in's end is measured from; tests pass their own. */
  now?: () => Date;
}

/**
 * One connection being checked: a tool's default one, or one the user
 * added, which the tool runs for with its own sign-in folder.
 */
interface Target {
  id: ConnectionId;
  tool: DefaultConnectionId;
  added?: AddedConnection | undefined;
}

/** What `target` sets over its tool's environment. */
function envOf({ added }: Target): Env {
  return added ? signInFolderEnv(added.harness, added.folder) : {};
}

/** `command`, run with `target`'s sign-in folder when it has its own. */
function commandFor({ added }: Target, command: string): string {
  return added ? inFolder(added.harness, added.folder, command) : command;
}

/**
 * Every connection's status, in the order Settings lists them: the default
 * ones, then those the user added.
 */
export function connectionStatuses(
  access: ConnectionAccess,
  added: readonly AddedConnection[] = [],
): Promise<ConnectionStatus[]> {
  const targets: Target[] = [
    ...DefaultConnectionId.options.map((id) => ({ id, tool: id })),
    ...added.map((connection) => ({
      id: connection.id,
      tool: connection.harness,
      added: connection,
    })),
  ];
  return Promise.all(
    targets.map((target) =>
      guarded(
        target,
        () => withUpdate(access, target),
        access.timeoutMs ?? CHECK_TIMEOUT_MS,
      ),
    ),
  );
}

/** The tool a default connection's row can install or update, if any. */
function installable({ tool, added }: Target): InstallTool | undefined {
  // An added connection runs the same program, whose own row offers it.
  return added ? undefined : InstallTool.safeParse(tool).data;
}

/**
 * `target`'s check, with Install for a tool that is missing and Update
 * for one with a newer version out.
 */
async function withUpdate(
  access: ConnectionAccess,
  target: Target,
): Promise<ConnectionStatus> {
  const tool = installable(target);
  // Looked up alongside the check, which takes longer.
  const latest = tool ? access.latest?.(tool) : undefined;
  const found = await check(access, target);
  if (!tool) return found;
  if (found.found === null)
    return {
      ...found,
      fixes: [
        { kind: 'run', tool, action: 'install', version: null },
        ...found.fixes,
      ],
    };
  const newest = await latest;
  if (!newest || !found.version || !isNewer(newest, found.version))
    return found;
  return {
    ...found,
    fixes: [
      ...found.fixes.slice(0, 3),
      { kind: 'run', tool, action: 'update', version: newest },
    ],
  };
}

function check(
  access: ConnectionAccess,
  target: Target,
): Promise<ConnectionStatus> {
  switch (target.tool) {
    case 'claude':
      return claudeStatus(access, { ...target, tool: 'claude' });
    case 'codex':
      return codexStatus(access, { ...target, tool: 'codex' });
    case 'gemini':
    case 'antigravity':
    case 'copilot':
      return acpStatus(access, target, target.tool);
    case 'local':
      return localStatus(access);
  }
}

/** A check that answers with its problem when it fails or takes too long. */
async function guarded(
  { id, tool }: Target,
  check: () => Promise<ConnectionStatus>,
  timeoutMs: number,
): Promise<ConnectionStatus> {
  const name = CONNECTION_DEFAULT_NAMES[tool];
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      check(),
      new Promise<ConnectionStatus>((resolve) => {
        timer = setTimeout(
          () =>
            resolve(
              status(id, {
                problem: `${name} did not answer in time. Check again, or update it.`,
                fixes: updateFix(tool),
              }),
            ),
          timeoutMs,
        );
      }),
    ]);
  } catch (error) {
    return status(id, {
      problem: `Ariadne could not check ${name}: ${error instanceof Error ? error.message : String(error)}`,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** A status's fields, any of which may be left out or undefined. */
type StatusFields = {
  [K in Exclude<keyof ConnectionStatus, 'id'>]?:
    ConnectionStatus[K] | undefined;
};

/** A status with everything not given left unknown. */
function status(id: ConnectionId, fields: StatusFields): ConnectionStatus {
  // What tools print has no length limit; the contract has, and one long
  // field would fail every row.
  const cut = (text: string | null | undefined, max: number) =>
    text?.slice(0, max) ?? null;
  return {
    id,
    found: cut(fields.found, MAX_CONNECTION_TEXT_CHARS),
    version: cut(fields.version, MAX_VERSION_CHARS),
    signedIn: fields.signedIn ?? null,
    account: cut(fields.account, MAX_ACCOUNT_CHARS),
    problem: cut(fields.problem, MAX_CONNECTION_TEXT_CHARS),
    ...(fields.warning
      ? { warning: cut(fields.warning, MAX_CONNECTION_TEXT_CHARS) }
      : {}),
    fixes: fields.fixes ?? [],
  };
}

function notInstalled({ id, tool }: Target): ConnectionStatus {
  return status(id, {
    problem: `${CONNECTION_DEFAULT_NAMES[tool]} is not installed on this computer.`,
    fixes: [{ kind: 'install', url: INSTALL_PAGES[tool] }],
  });
}

/**
 * Sign in: a button where Ariadne runs the tool's sign-in itself, else
 * the command to copy.
 */
function signInFix(
  target: Target & { tool: Exclude<DefaultConnectionId, 'local'> },
): ConnectionFix {
  const command = commandFor(target, RUN_HARNESSES[target.tool].signIn);
  return signsInHere(target.id)
    ? { kind: 'signIn', command }
    : { kind: 'command', command, label: 'Sign in' };
}

function signOutFix(target: Target, command: string): ConnectionFix {
  const full = commandFor(target, command);
  return signsInHere(target.id)
    ? { kind: 'signOut', command: full }
    : { kind: 'command', command: full, label: 'Sign out' };
}

/** From how many days before it ends a sign-in is warned about. */
export const SIGN_IN_WARNING_DAYS = 10;
/** How much earlier than the date it reports Claude Code's sign-in can end. */
const CLAUDE_EARLY_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A warning that Claude Code's sign-in ends soon, from the date `claude
 * auth status` reports (`loginExpiresAt`); undefined while it is further
 * off. Claude Code warns the same way, counting to the earliest it can end.
 */
export function signInEndsWarning(
  endsAt: string | undefined,
  now: Date,
): string | undefined {
  const ends = endsAt === undefined ? NaN : Date.parse(endsAt);
  if (Number.isNaN(ends)) return undefined;
  const left = ends - now.getTime();
  if (left > SIGN_IN_WARNING_DAYS * DAY_MS) return undefined;
  const days = Math.floor((left - CLAUDE_EARLY_DAYS * DAY_MS) / DAY_MS);
  const when =
    days <= 0
      ? 'can end at any time'
      : `can end in ${days} ${days === 1 ? 'day' : 'days'}`;
  return `This sign-in ${when}. Sign in again to keep runs and replies working.`;
}

function updateFix(id: DefaultConnectionId): ConnectionFix[] {
  const command = UPDATE_COMMANDS[id];
  return command ? [{ kind: 'command', command, label: 'Update' }] : [];
}

/**
 * Words written for a run ("then reply to try again") made right for
 * Settings, where the user checks again instead.
 */
export function forSettings(text: string): string {
  return text
    .replaceAll(', then reply to try again', ', then check again')
    .replaceAll('then reply to try again', 'then check again');
}

async function claudeStatus(
  { claude, now = () => new Date() }: ConnectionAccess,
  target: Target & { tool: 'claude' },
): Promise<ConnectionStatus> {
  const { id } = target;
  const path = await claude.claudePath();
  if (!path) return notInstalled(target);
  const env = { ...claude.env, ...envOf(target) };
  const [version, auth] = await Promise.all([
    programVersion(path, [], env),
    claudeAuth(path, env),
  ]);
  const found = { found: path, version, account: auth.account };
  switch (auth.state) {
    case 'notInstalled':
      return notInstalled(target);
    case 'signedIn': {
      const warning = signInEndsWarning(auth.endsAt, now());
      return status(id, {
        ...found,
        signedIn: true,
        warning,
        fixes: [
          ...(warning ? [signInFix(target)] : []),
          signOutFix(target, 'claude auth logout'),
        ],
      });
    }
    case 'signedOut':
      return status(id, {
        ...found,
        signedIn: false,
        problem: 'Claude Code is not signed in.',
        fixes: [signInFix(target)],
      });
    case 'apiKey':
      return status(id, {
        ...found,
        signedIn: false,
        problem: `Claude Code is set up with an API key${auth.keySource ? ` (from ${auth.keySource})` : ''}, which Ariadne doesn't use. Sign out of it, remove the key from Claude Code's settings (\`apiKeyHelper\` or an \`env\` block), and sign in with your Claude subscription.`,
        fixes: [signOutFix(target, 'claude auth logout'), signInFix(target)],
      });
    case 'unknown':
      return status(id, {
        ...found,
        problem:
          'Claude Code did not say whether it is signed in. Update it, then check again.',
        fixes: updateFix('claude'),
      });
  }
}

async function codexStatus(
  { codex }: ConnectionAccess,
  target: Target & { tool: 'codex' },
): Promise<ConnectionStatus> {
  const { id } = target;
  const path = await codex.path();
  if (!path) return notInstalled(target);
  const env = { ...codex.env, ...envOf(target) };
  const [version, signIn] = await Promise.all([
    programVersion(path, [], env),
    readCodexSignIn({ spawn: codex.spawn, env }, path),
  ]);
  if ('error' in signIn)
    return status(id, {
      found: path,
      version,
      problem: signIn.error,
      fixes: updateFix('codex'),
    });
  const problem = codexSignInProblem(signIn.read);
  const signedIn = problem === undefined;
  // Signed in some other way: sign out of that before signing in.
  const signOut: ConnectionFix[] =
    signIn.read.account === null ? [] : [signOutFix(target, 'codex logout')];
  return status(id, {
    found: path,
    version,
    signedIn,
    account: signedIn ? signIn.account : undefined,
    problem: problem && forSettings(problem),
    fixes: signedIn
      ? [signOutFix(target, 'codex logout')]
      : [...signOut, signInFix(target)],
  });
}

async function acpStatus(
  access: ConnectionAccess,
  target: Target,
  tool: AcpHarnessId,
): Promise<ConnectionStatus> {
  const { id } = target;
  const acp = access.acp[tool];
  const program = await acp.find();
  if (!program) return notInstalled(target);
  const home = access.home ?? acp.home ?? homedir();
  const env = { ...acp.env, ...acp.agent.extraEnv, ...envOf(target) };
  const [version, problem, account] = await Promise.all([
    programVersion(program.command, program.args, env),
    // Replies start in an empty folder of their own, with no project settings.
    acp.agent.signInProblem?.({ cwd: tmpdir(), home, env }),
    tool === 'gemini' ? geminiAccount(home, env) : undefined,
  ]);
  const found = [program.command, ...program.args].join(' ');
  if (problem !== undefined)
    return status(id, {
      found,
      version,
      signedIn: false,
      problem: forSettings(problem),
      fixes: [signInFix({ ...target, tool })],
    });
  // Antigravity and Copilot keep their login in the system keychain: only
  // a test tells.
  return status(id, {
    found,
    version,
    signedIn: tool === 'gemini' ? true : null,
    account: accountPart(account),
  });
}

async function localStatus({
  local,
}: ConnectionAccess): Promise<ConnectionStatus> {
  const server = await local.server();
  const count = server.models.length;
  const problem =
    server.error ??
    (count === 0
      ? 'The server has no models yet. Download one with its app or command line.'
      : undefined);
  return status('local', {
    found: server.url,
    account: count > 0 ? `${count} ${count === 1 ? 'model' : 'models'}` : null,
    problem,
    fixes: server.error ? [{ kind: 'install', url: INSTALL_PAGES.local }] : [],
  });
}
