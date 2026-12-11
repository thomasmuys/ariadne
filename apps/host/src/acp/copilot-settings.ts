import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { readSmall, withoutComments } from './settings-file.ts';

/**
 * How Copilot CLI is set up to reach its models, where it keeps that in a
 * file. It signs in to the user's GitHub account with `copilot login` and
 * keeps that login in the system keychain, so only starting it tells
 * whether it is signed in. It can also use models the user brings
 * (`providers.json` in its home folder, added with `/model`), which run on
 * the user's own keys rather than the Copilot subscription: a run checks
 * for those before it starts. The variables that do the same
 * (`COPILOT_PROVIDER_*`, a GitHub token) are left out of its environment.
 * Checked against Copilot CLI 1.0.124.
 */

/** What to do to sign in, ending a sentence for the user. */
export const COPILOT_SIGN_IN =
  'run `copilot login` in a terminal and sign in with your GitHub account, then reply to try again.';

/** Copilot CLI's home folder: `COPILOT_HOME`, or `.copilot` in `home`. */
export function copilotHome(home: string, env?: NodeJS.ProcessEnv): string {
  return env?.['COPILOT_HOME'] || join(home, '.copilot');
}

/** Whether `value` is a list or object with anything in it. */
function filled(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return (
    typeof value === 'object' && value !== null && Object.keys(value).length > 0
  );
}

/** Whether a providers file's JSON names any provider or model. */
function hasEntries(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value !== 'object' || value === null) return false;
  return Object.values(value as Record<string, unknown>).some(filled);
}

/**
 * Why the providers file stops a run, or undefined. A file Ariadne cannot
 * read stops it too: what it would make Copilot CLI use is not known.
 */
export function copilotProblemIn(
  text: string | undefined,
  name: string,
): string | undefined {
  if (!text?.trim()) return undefined;
  let providers: unknown;
  try {
    providers = JSON.parse(withoutComments(text)) as unknown;
  } catch {
    providers = undefined;
  }
  if (typeof providers !== 'object' || providers === null)
    return `Ariadne could not read ${name} to check which models Copilot CLI uses: fix the file or remove it, then reply to try again.`;
  if (!hasEntries(providers)) return undefined;
  return `Copilot CLI is set up with models you bring yourself (${name}), which use your own keys instead of your Copilot subscription: remove them with /model in \`copilot\`, then reply to try again.`;
}

/**
 * Why a run must not start with how Copilot CLI is set up, in words for
 * the user; undefined when it uses the user's Copilot subscription.
 */
export async function copilotSignInProblem(where: {
  home: string;
  env?: NodeJS.ProcessEnv | undefined;
}): Promise<string | undefined> {
  const folder = copilotHome(where.home, where.env);
  const path = join(folder, 'providers.json');
  const name = where.env?.['COPILOT_HOME'] ? path : '~/.copilot/providers.json';
  if (!(await present(path))) return undefined;
  // A file that is there but cannot be read (too large, not a file, no
  // access, too slow) stops the run, as an unreadable one does.
  return copilotProblemIn((await readSmall(path)) ?? '{', name);
}

/** Whether anything is at `path`; only a missing one answers false. */
async function present(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}
