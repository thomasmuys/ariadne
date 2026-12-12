import type { RunPermissionMode } from '@ariadne/contracts';
import { join } from 'node:path';
import { joinFor, onPath, type ProgramSearch } from '../installed-program.ts';
import {
  ANTIGRAVITY_SIGN_IN,
  antigravitySignInProblem,
} from './antigravity-settings.ts';
import { COPILOT_SIGN_IN, copilotSignInProblem } from './copilot-settings.ts';
import { geminiRunEnv, geminiSignInProblem } from './gemini-settings.ts';

/**
 * The ACP agents a run can use, and what Ariadne knows about each: where it
 * is installed, how it starts in ACP mode, how it signs in. Runs only ever
 * use the agent's own sign-in to the user's account (Google, or GitHub for
 * Copilot), never an API key or token: Ariadne never picks an auth method
 * for it (`authenticate`), strips key and token variables from its
 * environment, and checks what it is set up to use where the agent keeps
 * that in a file.
 */
export interface AcpAgent {
  /** Its name for the user, such as `Gemini CLI`. */
  name: string;
  /** A variable that names the program to start, for end-to-end runs. */
  pathVariable: string;
  /** Places it can be installed, best first. */
  candidates(search: ProgramSearch): string[];
  /** The arguments that start it as an ACP agent over stdio. */
  args: string[];
  /** What a run says when it is not installed. */
  notInstalled: string;
  /** What to do to sign in, ending a sentence for the user. */
  signIn: string;
  /**
   * Its mode ids for each permission mode, best first. A run sets the
   * first one the agent offers.
   */
  modes: Record<RunPermissionMode, string[]>;
  /**
   * Why a run must not start with how it is set up to sign in, in words
   * for the user; undefined when it uses the user's Google account. This
   * is each agent's own check: they keep their sign-in in different files.
   */
  signInProblem?(where: {
    cwd: string;
    home: string;
    /** The agent's environment, such as a connection's sign-in folder. */
    env?: NodeJS.ProcessEnv | undefined;
  }): Promise<string | undefined>;
  /** Variables it gets on top of the host's own, without API keys. */
  extraEnv?: Record<string, string>;
  /**
   * More variables an agent run gets, worked out from its environment
   * `env` as it starts (not for assistant replies).
   */
  runEnv?(env: NodeJS.ProcessEnv): Promise<Record<string, string>>;
  /**
   * Session settings (ACP config options) that runs and replies hold at
   * these values, by id: one that would let the agent act without asking
   * (Copilot CLI's `allow_all`). A session that keeps another value ends.
   */
  config?: Record<string, string>;
  /**
   * Variables only this agent never gets, on top of those no ACP agent
   * gets, and prefixes of more: ones that would sign it in some other way.
   */
  blockedEnv?: { names: string[]; prefixes: string[] };
  /**
   * Whether the pickers list its models, which it names when it opens a
   * session (`models`). A run or reply on a picked model switches to it
   * before the first message (`useModel`).
   */
  listsModels?: boolean;
  /** How the assistant starts it for one reply. */
  reply: AcpReplyProfile;
}

/**
 * How an agent starts for one assistant reply, with Ariadne's tools as its
 * only tools as far as it lets a client say so.
 */
interface AcpReplyProfile {
  /**
   * The arguments that start it as an ACP agent for a reply. `setup` is a
   * folder of the reply's own, outside the one it works in, holding
   * `files`; `server` is the name of the reply's MCP server, and `tools`
   * the names of its tools.
   */
  args(setup: string, server: string, tools: readonly string[]): string[];
  /** Files written to `setup` before it starts, by name. */
  files?(server: string): Record<string, string>;
  /**
   * True when `args` leave the model Ariadne's tools alone, so a call it
   * makes is one of them whatever kind the agent gives it.
   */
  onlyAriadneTools?: boolean;
}

/** The run harnesses that are ACP agents. */
const ACP_HARNESSES = ['gemini', 'antigravity', 'copilot'] as const;
export type AcpHarnessId = (typeof ACP_HARNESSES)[number];

/** Whether `harness` is one of the ACP agents. */
export function isAcpHarness(harness: string): harness is AcpHarnessId {
  return (ACP_HARNESSES as readonly string[]).includes(harness);
}

/** Mode ids ACP agents use: Gemini CLI's and Antigravity CLI's. */
const MODES: Record<RunPermissionMode, string[]> = {
  ask: ['default'],
  acceptEdits: ['autoEdit', 'accept-edits', 'acceptEdits', 'auto_edit'],
  plan: ['plan'],
};

const GEMINI_SIGN_IN =
  'run `gemini` in a terminal and choose Sign in with Google, then reply to try again.';

export const GEMINI_CLI: AcpAgent = {
  name: 'Gemini CLI',
  pathVariable: 'ARIADNE_GEMINI_PATH',
  candidates(search) {
    const { platform, env, home } = search;
    const joinPath = joinFor(platform);
    const candidates = onPath(search, 'gemini');
    if (platform === 'win32') {
      // npm's `gemini.cmd` needs a shell; start its script with node instead.
      const appData = env['APPDATA'];
      if (appData)
        candidates.push(
          joinPath(
            appData,
            'npm',
            'node_modules',
            '@google',
            'gemini-cli',
            'dist',
            'index.js',
          ),
        );
    } else {
      candidates.push(joinPath(home, '.local', 'bin', 'gemini'));
      if (platform === 'darwin')
        candidates.push('/opt/homebrew/bin/gemini', '/usr/local/bin/gemini');
      else candidates.push('/usr/local/bin/gemini', '/usr/bin/gemini');
    }
    return [...new Set(candidates)];
  },
  args: ['--acp'],
  notInstalled:
    'Gemini CLI is not installed on this computer, or no Node.js was found to run it. Install it (https://geminicli.com), sign in once by running `gemini` in a terminal and choosing Sign in with Google, then reply to try again.',
  signIn: GEMINI_SIGN_IN,
  modes: MODES,
  signInProblem: geminiSignInProblem,
  // Checked on Gemini CLI 0.73: `session/new` lists Auto and each model
  // the account may use (`models`), and `session/set_model` switches. An
  // older one lists none, and runs keep its default.
  listsModels: true,
  // Gemini CLI starts itself again in a child process with more memory
  // unless told not to; stopping a run would then leave that child running.
  extraEnv: { GEMINI_CLI_NO_RELAUNCH: 'true' },
  // Gemini CLI reads only GEMINI.md: runs follow AGENTS.md as well.
  runEnv: geminiRunEnv,
  reply: {
    // Only the reply's own MCP server loads (the user's are left out), the
    // empty folder it works in is trusted so that server loads at all, and
    // a policy denies every tool but MCP ones. Checked on Gemini CLI 0.73:
    // the model is then offered Ariadne's tools alone, which run without
    // asking, since Ariadne's own gate decides.
    args: (setup, server) => [
      '--acp',
      '--skip-trust',
      '--allowed-mcp-server-names',
      server,
      '--policy',
      join(setup, GEMINI_POLICY_FILE),
    ],
    files: () => ({ [GEMINI_POLICY_FILE]: GEMINI_REPLY_POLICY }),
  },
};

const GEMINI_POLICY_FILE = 'ariadne-reply.toml';

/**
 * Gemini CLI's policy for a reply. A rule for one server (`mcpName =
 * "ariadne"`) does not match its tools in 0.73, so the allow rule names
 * every MCP server: with `--allowed-mcp-server-names` that is the reply's.
 * An admin's policy outranks this one, so the reply also stops the moment
 * the agent calls a tool that is not Ariadne's.
 */
const GEMINI_REPLY_POLICY = `# Written by Ariadne for one assistant reply.
[[rule]]
toolName = "*"
decision = "deny"
priority = 998
denyMessage = "Only Ariadne's tools are available here."

[[rule]]
mcpName = "*"
toolName = "*"
decision = "allow"
priority = 999
`;

export const ANTIGRAVITY_CLI: AcpAgent = {
  name: 'Antigravity CLI',
  pathVariable: 'ARIADNE_ANTIGRAVITY_PATH',
  candidates(search) {
    const { platform, env, home } = search;
    const joinPath = joinFor(platform);
    const candidates = onPath(search, 'agy');
    if (platform === 'win32') {
      // Where its installer puts it, which it does not always add to PATH.
      const localAppData = env['LOCALAPPDATA'];
      if (localAppData)
        candidates.push(joinPath(localAppData, 'agy', 'bin', 'agy.exe'));
    } else {
      candidates.push(joinPath(home, '.local', 'bin', 'agy'));
      if (platform === 'darwin')
        candidates.push('/opt/homebrew/bin/agy', '/usr/local/bin/agy');
      else candidates.push('/usr/local/bin/agy', '/usr/bin/agy');
    }
    return [...new Set(candidates)];
  },
  args: ['acp'],
  notInstalled:
    'Antigravity CLI is not installed on this computer. Install it (https://antigravity.google/docs/cli/install), sign in once by running `agy` in a terminal and choosing your Google account, then reply to try again.',
  signIn: ANTIGRAVITY_SIGN_IN,
  // `default` asks, `accept-edits` writes files without asking, `plan`
  // plans; its `auto` mode never asks, so runs leave it.
  modes: MODES,
  signInProblem: antigravitySignInProblem,
  reply: {
    // Its docs: MCP servers a client sends over HTTP need a worker process
    // per session. It has no switch for its own tools; Ariadne refuses
    // their permission requests instead.
    args: () => ['acp', '--process-per-session'],
  },
};

/** Copilot CLI's mode ids, which are ACP's own links for each mode. */
export const COPILOT_MODE =
  'https://agentclientprotocol.com/protocol/session-modes#';

export const COPILOT_CLI: AcpAgent = {
  name: 'Copilot CLI',
  pathVariable: 'ARIADNE_COPILOT_PATH',
  candidates(search) {
    const { platform, env, home } = search;
    const joinPath = joinFor(platform);
    const candidates = onPath(search, 'copilot');
    if (platform === 'win32') {
      // WinGet's links folder, which is not always on an app's PATH, and
      // npm's package, whose `copilot.cmd` needs a shell: start its script
      // with node instead.
      const localAppData = env['LOCALAPPDATA'];
      if (localAppData)
        candidates.push(
          joinPath(localAppData, 'Microsoft', 'WinGet', 'Links', 'copilot.exe'),
        );
      const appData = env['APPDATA'];
      if (appData)
        candidates.push(
          joinPath(
            appData,
            'npm',
            'node_modules',
            '@github',
            'copilot',
            'npm-loader.js',
          ),
        );
    } else {
      candidates.push(joinPath(home, '.local', 'bin', 'copilot'));
      if (platform === 'darwin')
        candidates.push('/opt/homebrew/bin/copilot', '/usr/local/bin/copilot');
      else candidates.push('/usr/local/bin/copilot', '/usr/bin/copilot');
    }
    return [...new Set(candidates)];
  },
  args: ['--acp', '--stdio'],
  notInstalled:
    'Copilot CLI is not installed on this computer. Install it (https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli), sign in once by running `copilot login` in a terminal, then reply to try again.',
  signIn: COPILOT_SIGN_IN,
  // `agent` asks before it acts, `plan` plans; `autopilot` turns on
  // allow-all and never asks, so runs leave it.
  modes: {
    ask: [`${COPILOT_MODE}agent`],
    acceptEdits: [`${COPILOT_MODE}agent`],
    plan: [`${COPILOT_MODE}plan`],
  },
  signInProblem: copilotSignInProblem,
  // Manual: it asks before tools, paths and URLs, rather than letting a
  // model judge (`auto`) or approving everything (`on`).
  config: { allow_all: 'off' },
  // Checked on Copilot CLI 1.0.124: `session/new` lists `auto` and each
  // model the account may use, with the one it uses now.
  listsModels: true,
  // A GitHub token wins over its own login; a file of models the user
  // brings, its own provider (`COPILOT_PROVIDER_*`) and offline mode use
  // the user's own keys; and allow-all approves every tool. Only Copilot
  // CLI loses them: Gemini CLI's shell commands may still need `gh`.
  blockedEnv: {
    names: [
      'COPILOT_GITHUB_TOKEN',
      'GH_TOKEN',
      'GITHUB_TOKEN',
      'COPILOT_PROVIDERS_CONFIG',
      'COPILOT_OFFLINE',
      'COPILOT_ALLOW_ALL',
    ],
    prefixes: ['COPILOT_PROVIDER_'],
  },
  reply: {
    // Its built-in MCP servers (GitHub's) and the user's instructions stay
    // out, and the model is offered the reply's tools alone, which Copilot
    // CLI names `<server>-<tool>` and takes only by full name. Checked on
    // Copilot CLI 1.0.124: its own shell, file and agent tools are gone.
    args: (_setup, server, tools) => [
      '--acp',
      '--stdio',
      '--disable-builtin-mcps',
      '--no-custom-instructions',
      '--no-ask-user',
      `--available-tools=${tools.map((tool) => `${server}-${tool}`).join(',')}`,
    ],
    onlyAriadneTools: true,
  },
};

/**
 * Environment variables ACP agents never get from Ariadne. Each would make
 * them use an API key or a cloud project's billing instead of the user's
 * own sign-in. The rest are Ariadne's own and mean nothing to them.
 */
const BLOCKED_ENV = [
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GOOGLE_GENAI_USE_VERTEXAI',
  // Vertex's new name in Google's Gen AI SDK, which Antigravity is built on.
  'GOOGLE_GENAI_USE_ENTERPRISE',
  'GOOGLE_APPLICATION_CREDENTIALS',
  // Antigravity CLI: Application Default Credentials, and another endpoint.
  'AGY_ADC_AUTH',
  'GOOGLE_GEMINI_BASE_URL',
  'ELECTRON_RUN_AS_NODE',
];

/**
 * Prefixes of variables ACP agents never get: Ariadne's own, and Antigravity
 * CLI's gateway settings (`AGY_LLM_GATEWAY_*`), which send its model calls to
 * another endpoint.
 */
const BLOCKED_PREFIXES = ['ARIADNE_', 'AGY_LLM_GATEWAY_'];

/**
 * The environment an ACP agent starts with: the host's own, without API
 * keys, and without `agent`'s own blocked variables when it is given.
 */
export function acpEnv(
  source: NodeJS.ProcessEnv,
  agent?: Pick<AcpAgent, 'blockedEnv'>,
): Record<string, string | undefined> {
  const names = [...BLOCKED_ENV, ...(agent?.blockedEnv?.names ?? [])];
  const prefixes = [
    ...BLOCKED_PREFIXES,
    ...(agent?.blockedEnv?.prefixes ?? []),
  ];
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(source)) {
    const upper = key.toUpperCase();
    if (names.includes(upper)) continue;
    if (prefixes.some((prefix) => upper.startsWith(prefix))) continue;
    env[key] = value;
  }
  return env;
}
