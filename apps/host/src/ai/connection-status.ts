import {
  CONNECTION_DEFAULT_NAMES,
  MAX_ACCOUNT_CHARS,
  MAX_CONNECTION_TEXT_CHARS,
  MAX_VERSION_CHARS,
  RUN_HARNESSES,
  type ConnectionFix,
  type ConnectionId,
  type ConnectionStatus,
  type LocalServer,
} from '@ariadne/contracts';
import { homedir, tmpdir } from 'node:os';
import type { AcpAccess } from '../acp/acp-access.ts';
import { geminiAccount } from '../acp/gemini-settings.ts';
import { accountPart } from '../account-text.ts';
import { claudeAuth } from '../claude-code/claude-sign-in.ts';
import { readCodexSignIn } from '../codex/codex-account.ts';
import { codexSignInProblem, type CodexAccess } from '../codex/codex.ts';
import { programVersion } from '../installed-program.ts';

/**
 * How each connection is set up on this computer, for Settings › AI: is
 * the tool installed and where, its version, whether it is signed in to
 * the user's subscription and as whom, and what to do about a problem.
 * Every check reads what the tool keeps on disk or asks it without a
 * model, so none uses the subscription; each has a time limit.
 */

/** Where each tool is installed from. */
const INSTALL_PAGES: Record<ConnectionId, string> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  gemini: 'https://geminicli.com',
  antigravity: 'https://antigravity.google/docs/cli/install',
  local: 'https://ollama.com/download',
};

/** How each tool updates itself, where it has a command for that. */
const UPDATE_COMMANDS: Partial<Record<ConnectionId, string>> = {
  claude: 'claude update',
  codex: 'npm install -g @openai/codex@latest',
  gemini: 'npm install -g @google/gemini-cli@latest',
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
  acp: Record<'gemini' | 'antigravity', AcpAccess>;
  local: { server(): Promise<LocalServer> };
  /** The home folder whose tool settings are read. */
  home?: string;
  timeoutMs?: number;
}

/** Every connection's status, in the order Settings lists them. */
export function connectionStatuses(
  access: ConnectionAccess,
): Promise<ConnectionStatus[]> {
  const checks: Record<ConnectionId, () => Promise<ConnectionStatus>> = {
    claude: () => claudeStatus(access),
    codex: () => codexStatus(access),
    gemini: () => acpStatus(access, 'gemini'),
    antigravity: () => acpStatus(access, 'antigravity'),
    local: () => localStatus(access),
  };
  return Promise.all(
    (Object.keys(checks) as ConnectionId[]).map((id) =>
      guarded(id, checks[id], access.timeoutMs ?? CHECK_TIMEOUT_MS),
    ),
  );
}

/** A check that answers with its problem when it fails or takes too long. */
async function guarded(
  id: ConnectionId,
  check: () => Promise<ConnectionStatus>,
  timeoutMs: number,
): Promise<ConnectionStatus> {
  const name = CONNECTION_DEFAULT_NAMES[id];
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
                fixes: updateFix(id),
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
    fixes: fields.fixes ?? [],
  };
}

function notInstalled(id: ConnectionId): ConnectionStatus {
  return status(id, {
    problem: `${CONNECTION_DEFAULT_NAMES[id]} is not installed on this computer.`,
    fixes: [{ kind: 'install', url: INSTALL_PAGES[id] }],
  });
}

const signInFix = (id: Exclude<ConnectionId, 'local'>): ConnectionFix => ({
  kind: 'command',
  command: RUN_HARNESSES[id].signIn,
  label: 'Sign in',
});

function updateFix(id: ConnectionId): ConnectionFix[] {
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

async function claudeStatus({
  claude,
}: ConnectionAccess): Promise<ConnectionStatus> {
  const path = await claude.claudePath();
  if (!path) return notInstalled('claude');
  const [version, auth] = await Promise.all([
    programVersion(path, [], claude.env),
    claudeAuth(path, claude.env),
  ]);
  const found = { found: path, version, account: auth.account };
  switch (auth.state) {
    case 'notInstalled':
      return notInstalled('claude');
    case 'signedIn':
      return status('claude', { ...found, signedIn: true });
    case 'signedOut':
      return status('claude', {
        ...found,
        signedIn: false,
        problem: 'Claude Code is not signed in.',
        fixes: [signInFix('claude')],
      });
    case 'apiKey':
      return status('claude', {
        ...found,
        signedIn: false,
        problem: `Claude Code is set up with an API key${auth.keySource ? ` (from ${auth.keySource})` : ''}, which Ariadne doesn't use. Sign out of it, remove the key from Claude Code's settings (\`apiKeyHelper\` or an \`env\` block), and sign in with your Claude subscription.`,
        fixes: [
          { kind: 'command', command: 'claude auth logout', label: 'Sign out' },
          signInFix('claude'),
        ],
      });
    case 'unknown':
      return status('claude', {
        ...found,
        problem:
          'Claude Code did not say whether it is signed in. Update it, then check again.',
        fixes: updateFix('claude'),
      });
  }
}

async function codexStatus({
  codex,
}: ConnectionAccess): Promise<ConnectionStatus> {
  const path = await codex.path();
  if (!path) return notInstalled('codex');
  const [version, signIn] = await Promise.all([
    programVersion(path, [], codex.env),
    readCodexSignIn(codex, path),
  ]);
  if ('error' in signIn)
    return status('codex', {
      found: path,
      version,
      problem: signIn.error,
      fixes: updateFix('codex'),
    });
  const problem = codexSignInProblem(signIn.read);
  const signedIn = problem === undefined;
  // Signed in some other way: sign out of that before signing in.
  const signOut: ConnectionFix[] =
    signIn.read.account === null
      ? []
      : [{ kind: 'command', command: 'codex logout', label: 'Sign out' }];
  return status('codex', {
    found: path,
    version,
    signedIn,
    account: signedIn ? signIn.account : undefined,
    problem: problem && forSettings(problem),
    fixes: signedIn ? [] : [...signOut, signInFix('codex')],
  });
}

async function acpStatus(
  access: ConnectionAccess,
  id: 'gemini' | 'antigravity',
): Promise<ConnectionStatus> {
  const acp = access.acp[id];
  const program = await acp.find();
  if (!program) return notInstalled(id);
  const home = access.home ?? acp.home ?? homedir();
  const env = { ...acp.env, ...acp.agent.extraEnv };
  const [version, problem, account] = await Promise.all([
    programVersion(program.command, program.args, env),
    // Replies start in an empty folder of their own, with no project settings.
    acp.agent.signInProblem?.({ cwd: tmpdir(), home }),
    id === 'gemini' ? geminiAccount(home, acp.env) : undefined,
  ]);
  const found = [program.command, ...program.args].join(' ');
  if (problem !== undefined)
    return status(id, {
      found,
      version,
      signedIn: false,
      problem: forSettings(problem),
      fixes: [signInFix(id)],
    });
  // Antigravity keeps its login in the system keychain: only a test tells.
  return status(id, {
    found,
    version,
    signedIn: id === 'gemini' ? true : null,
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
