import {
  spawnLines,
  type LineChannel,
  type SpawnOptions,
} from '../line-rpc.ts';

/** Starts the user's Codex as an app server. Tests pass a stand-in. */
export type SpawnCodex = (path: string, options: SpawnOptions) => LineChannel;

export const spawnCodex: SpawnCodex = (path, options) =>
  spawnLines(path, ['app-server'], options);

/**
 * What Ariadne knows about Codex's sign-in and errors. Runs only ever use
 * the user's ChatGPT plan through their own `codex login`, never an API key.
 */

/**
 * Environment variables Codex never gets from Ariadne. Each would make it
 * use an API key or another endpoint instead of the user's ChatGPT plan.
 * The rest are Ariadne's own and mean nothing to Codex.
 */
const BLOCKED_ENV = [
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  'OPENAI_BASE_URL',
  'AZURE_OPENAI_API_KEY',
  'ELECTRON_RUN_AS_NODE',
];

/** The environment Codex starts with: the host's own, without API keys. */
export function codexEnv(
  source: NodeJS.ProcessEnv,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(source)) {
    if (BLOCKED_ENV.includes(key.toUpperCase())) continue;
    if (key.toUpperCase().startsWith('ARIADNE_')) continue;
    env[key] = value;
  }
  return env;
}

/** What Codex's `account/read` answers, as far as Ariadne reads it. */
export interface CodexAccount {
  account: { type: string } | null;
  requiresOpenaiAuth: boolean;
}

const SIGN_IN =
  'run `codex login` in a terminal and choose Sign in with ChatGPT, then reply to try again.';

/**
 * Why a run must not go on with how Codex signed in, in words for the user;
 * undefined when it uses a ChatGPT plan.
 */
export function codexSignInProblem(read: CodexAccount): string | undefined {
  const type = read.account?.type;
  if (type === 'chatgpt') return undefined;
  if (type === undefined)
    return read.requiresOpenaiAuth
      ? `Codex is not signed in: ${SIGN_IN}`
      : `Codex is set up to use another model provider, not your ChatGPT plan. Remove it from Codex's config, ${SIGN_IN}`;
  if (type === 'apiKey')
    return `Codex would sign in with an API key, not your ChatGPT plan. Run \`codex logout\`, then ${SIGN_IN}`;
  return `Codex would sign in with ${type}, not your ChatGPT plan. Run \`codex logout\`, then ${SIGN_IN}`;
}

/** Words for the user about errors Codex reports, by `codexErrorInfo`. */
const ERROR_TEXT: Record<string, string> = {
  unauthorized: `Codex is not signed in: ${SIGN_IN}`,
  usageLimitExceeded:
    'ChatGPT usage limit reached. Reply later to continue where it stopped.',
  contextWindowExceeded:
    'The conversation is too long for the model. Start a new run to go on.',
  serverOverloaded: 'Codex is overloaded right now. Reply to try again.',
};

/**
 * Words for the user about an error Codex reported. `info` is its
 * `codexErrorInfo`: a name, or an object keyed by one.
 */
export function codexErrorText(message: string, info: unknown): string {
  const kind =
    typeof info === 'string'
      ? info
      : typeof info === 'object' && info !== null
        ? Object.keys(info)[0]
        : undefined;
  return (kind && ERROR_TEXT[kind]) || message || 'Codex reported an error.';
}
