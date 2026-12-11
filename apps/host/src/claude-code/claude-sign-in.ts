import type { ClaudeSignIn } from '@ariadne/contracts';
import { execFile } from 'node:child_process';
import { z } from 'zod';
import { accountPart, planName } from '../account-text.ts';

/**
 * Asking the installed Claude Code whether it is signed in, with
 * `claude auth status --json`. It prints JSON either way and exits 1 when
 * nobody is signed in, so the answer is read from its output, not its code.
 */

/** Longest the check may take; a first start can be slow. */
const STATUS_TIMEOUT_MS = 15_000;
/** Most output read: the answer is a few hundred bytes. */
const MAX_STATUS_BYTES = 64 * 1024;

/** A text field it may leave out, or set to null; anything else is dropped. */
const OptionalText = z.string().optional().catch(undefined);

const AuthStatus = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string().optional(),
  apiKeySource: z.string().optional(),
  email: OptionalText,
  orgName: OptionalText,
  subscriptionType: OptionalText,
  /**
   * When the claude.ai sign-in ends (ISO time), as far as Claude Code
   * knows; renewing its access token doesn't move it. Null or left out by
   * older versions.
   */
  loginExpiresAt: OptionalText,
});

/** Who Claude Code is signed in as, as `claude auth status` says. */
export interface ClaudeAuth {
  state: ClaudeSignIn;
  /** The account and plan, such as `ada@example.com · Max plan`. */
  account: string | undefined;
  /** Where an API key it would use comes from, such as `apiKeyHelper`. */
  keySource?: string | undefined;
  /** When the sign-in ends, an ISO time, where Claude Code says so. */
  endsAt?: string | undefined;
}

/** What `claude auth status --json` printed, as a sign-in and account. */
export function authFromStatus(output: string): ClaudeAuth {
  let json: unknown;
  try {
    json = JSON.parse(output);
  } catch {
    // Not JSON: a version without `auth status`, or a usage message.
    return { state: 'unknown', account: undefined };
  }
  const status = AuthStatus.safeParse(json);
  if (!status.success) return { state: 'unknown', account: undefined };
  const { loggedIn, authMethod, apiKeySource } = status.data;
  if (!loggedIn) return { state: 'signedOut', account: undefined };
  const account = [
    accountPart(status.data.email),
    accountPart(status.data.orgName),
    planName(status.data.subscriptionType),
  ].filter(Boolean);
  // Runs refuse an API key (see `signInProblem`), so it does not count.
  const keyed = authMethod === 'api_key' || Boolean(apiKeySource);
  const endsAt = status.data.loginExpiresAt;
  return {
    state: keyed ? 'apiKey' : 'signedIn',
    account: account.length > 0 ? account.join(' · ') : undefined,
    ...(keyed ? { keySource: accountPart(apiKeySource) } : {}),
    ...(endsAt && !Number.isNaN(Date.parse(endsAt)) ? { endsAt } : {}),
  };
}

/** What `claude auth status --json` printed, as a sign-in state. */
export function signInFromStatus(output: string): ClaudeSignIn {
  return authFromStatus(output).state;
}

/** Runs the program and settles with what it printed, or why it failed. */
export type RunStatus = (
  path: string,
  env: Record<string, string | undefined>,
) => Promise<{ stdout: string } | { notFound: boolean }>;

const runStatus: RunStatus = (path, env) =>
  new Promise((resolve) => {
    execFile(
      path,
      ['auth', 'status', '--json'],
      {
        env,
        timeout: STATUS_TIMEOUT_MS,
        maxBuffer: MAX_STATUS_BYTES,
        windowsHide: true,
      },
      (error, stdout) => {
        // Exit code 1 still printed the answer.
        if (error && !stdout) resolve({ notFound: error.code === 'ENOENT' });
        else resolve({ stdout });
      },
    );
  });

/**
 * Whether the Claude Code at `path` (undefined: none found) is signed in to
 * the user's subscription, and to which account and plan. Started with the
 * same environment runs get, so it answers for the sign-in a run would use.
 */
export async function claudeAuth(
  path: string | undefined,
  env: Record<string, string | undefined>,
  run: RunStatus = runStatus,
): Promise<ClaudeAuth> {
  if (!path) return { state: 'notInstalled', account: undefined };
  const answer = await run(path, env);
  if ('stdout' in answer) return authFromStatus(answer.stdout);
  return {
    state: answer.notFound ? 'notInstalled' : 'unknown',
    account: undefined,
  };
}
