import type {
  Options,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';

/** Starts Claude Code. The real one is the Agent SDK's `query`; tests fake it. */
export type RunQuery = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => AsyncIterable<SDKMessage>;

/** The Agent SDK, loaded on first use so a host that never runs one skips it. */
export const defaultQuery: RunQuery = (params) => {
  async function* run(): AsyncGenerator<SDKMessage> {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    yield* query(params);
  }
  return run();
};

/**
 * Environment variables Claude Code never gets from Ariadne. Each would bill
 * an API account or a cloud instead of the user's Claude subscription. The
 * rest are Ariadne's own and mean nothing to Claude Code.
 */
const BLOCKED_ENV = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'ELECTRON_RUN_AS_NODE',
];

/**
 * The environment Claude Code starts with: the host's own, without API keys
 * or cloud settings, so it signs in the way `claude auth login` set up.
 */
export function claudeEnv(
  source: NodeJS.ProcessEnv,
  version = 'dev',
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(source)) {
    if (BLOCKED_ENV.includes(key.toUpperCase())) continue;
    if (key.toUpperCase().startsWith('ARIADNE_')) continue;
    env[key] = value;
  }
  env['CLAUDE_AGENT_SDK_CLIENT_APP'] = `ariadne/${version}`;
  return env;
}

/**
 * Sign-ins that use the user's Claude subscription: `none` is what Claude
 * Code reports for a claude.ai login, `oauth` what older versions reported.
 */
const SUBSCRIPTION_SOURCES = new Set<string>(['none', 'oauth']);

/**
 * Why a run must not go on with how Claude Code signed in, in words for the
 * user; undefined when it uses the subscription. Runs only ever use the
 * user's subscription. A key can still come from Claude Code's own settings
 * (an `env` block, `apiKeyHelper`).
 */
export function signInProblem(apiKeySource: string): string | undefined {
  if (SUBSCRIPTION_SOURCES.has(apiKeySource)) return undefined;
  return `Claude Code would sign in with an API key (${apiKeySource}), not your Claude subscription. Remove the key from Claude Code's settings, run \`claude auth login\`, then reply to try again.`;
}

/** Words for the user about errors Claude Code reports on its messages. */
const ERROR_TEXT: Record<string, string> = {
  authentication_failed:
    'Claude Code is not signed in. Run `claude auth login` in a terminal, then reply to try again.',
  oauth_org_not_allowed:
    'This Claude account cannot use Claude Code. Sign in with another one (`claude auth login`), then reply to try again.',
  billing_error:
    'Your Claude plan does not cover this. Check your subscription, then reply to try again.',
  rate_limit:
    'Claude usage limit reached. Reply later to continue where it stopped.',
  overloaded: 'Claude is overloaded right now. Reply to try again.',
  model_not_found: 'Claude Code does not know this model.',
};

/** Words for the user about an error Claude Code reported on a message. */
export function claudeErrorText(error: string): string {
  return ERROR_TEXT[error] ?? `Claude Code reported ${error}.`;
}
