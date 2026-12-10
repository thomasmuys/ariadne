import type { ClaudeSignIn } from '@ariadne/contracts';
import { execFile } from 'node:child_process';
import { z } from 'zod';

/**
 * Asking the installed Claude Code whether it is signed in, with
 * `claude auth status --json`. It prints JSON either way and exits 1 when
 * nobody is signed in, so the answer is read from its output, not its code.
 */

/** Longest the check may take; a first start can be slow. */
const STATUS_TIMEOUT_MS = 15_000;
/** Most output read: the answer is a few hundred bytes. */
const MAX_STATUS_BYTES = 64 * 1024;

const AuthStatus = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string().optional(),
  apiKeySource: z.string().optional(),
});

/** What `claude auth status --json` printed, as a sign-in state. */
export function signInFromStatus(output: string): ClaudeSignIn {
  let json: unknown;
  try {
    json = JSON.parse(output);
  } catch {
    // Not JSON: a version without `auth status`, or a usage message.
    return 'unknown';
  }
  const status = AuthStatus.safeParse(json);
  if (!status.success) return 'unknown';
  const { loggedIn, authMethod, apiKeySource } = status.data;
  if (!loggedIn) return 'signedOut';
  // Runs refuse an API key (see `signInProblem`), so it does not count.
  return authMethod === 'api_key' || apiKeySource ? 'apiKey' : 'signedIn';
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
 * the user's subscription. Started with the same environment runs get, so
 * it answers for the sign-in a run would use.
 */
export async function claudeSignIn(
  path: string | undefined,
  env: Record<string, string | undefined>,
  run: RunStatus = runStatus,
): Promise<ClaudeSignIn> {
  if (!path) return 'notInstalled';
  const answer = await run(path, env);
  if ('stdout' in answer) return signInFromStatus(answer.stdout);
  return answer.notFound ? 'notInstalled' : 'unknown';
}
