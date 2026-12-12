/*
 * Problems with how Claude Code signed in, which stop every reply and run
 * until the user fixes them. The host words them (`claudeErrorText`) and
 * stores the words on the answer or run; the app reads the kind back from
 * those words, to offer the one action that fixes it and to hold Retry
 * back until the connection works again.
 */

/**
 * - `signIn`: nobody is signed in.
 * - `account`: the account signed in can't use Claude Code.
 * - `apiKey`: Claude Code would use an API key, which Ariadne never does.
 * - `plan`: the plan does not cover what was asked.
 */
export type SignInProblemKind = 'signIn' | 'account' | 'apiKey' | 'plan';

/** Where Settings keeps the Sign in and Sign out buttons, as the app names it. */
const SETTINGS = 'Settings › Assistant and subscriptions';

/**
 * What the user is told about each problem, besides an API key's. The app
 * reads the kind back from these words: when you change one, add the old
 * words to `EARLIER_TEXT`, so answers stored before still show their fix.
 */
export const CLAUDE_PROBLEM_TEXT = {
  signIn: `Claude Code is not signed in. Sign in under ${SETTINGS}, then try again.`,
  account: `This Claude account cannot use Claude Code. Sign out under ${SETTINGS} and sign in with another account, then try again.`,
  plan: 'Your Claude plan does not cover this. Check your plan on claude.ai, then try again.',
} as const satisfies Partial<Record<SignInProblemKind, string>>;

const API_KEY_START = 'Claude Code would sign in with an API key';

/** What the user is told when Claude Code would use a key from `source`. */
export function claudeApiKeyText(source: string): string {
  return `${API_KEY_START} (${source}), not your Claude subscription. Remove the key from Claude Code's settings, sign in under ${SETTINGS}, then try again.`;
}

/** Words earlier builds stored, which still show on older answers. */
const EARLIER_TEXT: Record<string, SignInProblemKind> = {
  'Claude Code is not signed in. Run `claude auth login` in a terminal, then reply to try again.':
    'signIn',
  'This Claude account cannot use Claude Code. Sign in with another one (`claude auth login`), then reply to try again.':
    'account',
  'Your Claude plan does not cover this. Check your subscription, then reply to try again.':
    'plan',
};

const KINDS = new Map<string, SignInProblemKind>([
  ...Object.entries(EARLIER_TEXT),
  ...Object.entries(CLAUDE_PROBLEM_TEXT).map(
    ([kind, text]) => [text, kind as SignInProblemKind] as const,
  ),
]);

/** The sign-in problem an error stored on an answer names, if it is one. */
export function signInProblemOf(
  error: string | null | undefined,
): SignInProblemKind | undefined {
  if (!error) return undefined;
  if (error.startsWith(API_KEY_START)) return 'apiKey';
  return KINDS.get(error);
}

/**
 * Whether asking again can only work once the connection's check says it is
 * fixed. A check can't tell an account that may use Claude Code, or a plan
 * that covers a question, so Retry stays for those.
 */
export function blocksRetry(kind: SignInProblemKind | undefined): boolean {
  return kind === 'signIn' || kind === 'apiKey';
}
