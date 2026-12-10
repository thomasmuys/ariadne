import type { RunPermissionMode } from '@ariadne/contracts';
import { join } from 'node:path';
import { joinFor, onPath, type ProgramSearch } from '../installed-program.ts';
import {
  ANTIGRAVITY_SIGN_IN,
  antigravitySignInProblem,
} from './antigravity-settings.ts';
import { geminiSignInProblem } from './gemini-settings.ts';

/**
 * The ACP agents a run can use, and what Ariadne knows about each: where it
 * is installed, how it starts in ACP mode, how it signs in. Runs only ever
 * use the agent's own sign-in to the user's Google account, never an API
 * key: Ariadne never picks an auth method for it (`authenticate`), strips
 * key variables from its environment, and checks what it is set up to use
 * where the agent keeps that in a file.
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
  /** How the assistant starts it for one reply. */
  reply: AcpReplyProfile;
}

/**
 * How an agent starts for one assistant reply, with Ariadne's tools as its
 * only tools as far as it lets a client say so.
 */
export interface AcpReplyProfile {
  /**
   * The arguments that start it as an ACP agent for a reply. `setup` is a
   * folder of the reply's own, outside the one it works in, holding
   * `files`; `server` is the name of the reply's MCP server.
   */
  args(setup: string, server: string): string[];
  /** Files written to `setup` before it starts, by name. */
  files?(server: string): Record<string, string>;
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
  // Gemini CLI starts itself again in a child process with more memory
  // unless told not to; stopping a run would then leave that child running.
  extraEnv: { GEMINI_CLI_NO_RELAUNCH: 'true' },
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

/**
 * Environment variables ACP agents never get from Ariadne. Each would make
 * them use an API key or a cloud project's billing instead of the user's
 * own Google sign-in. The rest are Ariadne's own and mean nothing to them.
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

/** The environment an ACP agent starts with: the host's own, without API keys. */
export function acpEnv(
  source: NodeJS.ProcessEnv,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(source)) {
    const upper = key.toUpperCase();
    if (BLOCKED_ENV.includes(upper)) continue;
    if (BLOCKED_PREFIXES.some((prefix) => upper.startsWith(prefix))) continue;
    env[key] = value;
  }
  return env;
}
