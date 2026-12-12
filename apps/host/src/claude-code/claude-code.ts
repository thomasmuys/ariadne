import type {
  Options,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { CLAUDE_PROBLEM_TEXT, claudeApiKeyText } from '@ariadne/contracts';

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
  return claudeApiKeyText(apiKeySource);
}

/** Words for the user about errors Claude Code reports on its messages. */
const ERROR_TEXT: Record<string, string> = {
  authentication_failed: CLAUDE_PROBLEM_TEXT.signIn,
  oauth_org_not_allowed: CLAUDE_PROBLEM_TEXT.account,
  billing_error: CLAUDE_PROBLEM_TEXT.plan,
  account_on_hold:
    'Your Claude account is on hold. Check it on claude.ai, then try again.',
  verification_required:
    'Claude needs you to verify your account. Do that on claude.ai, then try again.',
  cloud_credential_error:
    "Claude Code is set up for a cloud provider's account, which Ariadne doesn't use. Sign in with your Claude subscription under Settings › Assistant and subscriptions, then try again.",
  max_output_tokens: 'Claude Code reached its answer length limit.',
  rate_limit:
    'Claude usage limit reached. Reply later to continue where it stopped.',
  overloaded: 'Claude is overloaded right now. Reply to try again.',
  model_not_found: 'Claude Code does not know this model.',
};

/** Words for the user about an error Claude Code reported on a message. */
export function claudeErrorText(error: string): string {
  return ERROR_TEXT[error] ?? `Claude Code reported ${error}.`;
}
