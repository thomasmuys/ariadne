import { join } from 'node:path';
import { fieldsOf, objectOf, readSmall } from './settings-file.ts';

/**
 * Which sign-in Antigravity CLI is set up to use, where it keeps that in a
 * file. It signs in with the Google account saved in the system keychain
 * unless its settings send it elsewhere: `modelProvider` (`gemini` makes it
 * use `GEMINI_API_KEY`) in its own settings, or `enableAdc` in the settings
 * Antigravity's programs share, which signs in with Application Default
 * Credentials and a Google Cloud project's billing (Agent Platform). Ariadne
 * leaves the matching variables out of its environment, and a run checks
 * these settings before it starts. A missing Google login needs no check of
 * its own: Antigravity CLI then answers that it needs a sign-in.
 */

/** What to do to sign in, ending a sentence for the user. */
export const ANTIGRAVITY_SIGN_IN =
  'run `agy` in a terminal and sign in with your Google account, then reply to try again.';
const SIGN_IN = ANTIGRAVITY_SIGN_IN;

/** Antigravity CLI's own settings, and those its programs share. */
export function antigravitySettingsFiles(home: string): {
  cli: string;
  shared: string;
} {
  return {
    cli: join(home, '.gemini', 'antigravity-cli', 'settings.json'),
    shared: join(home, '.gemini', 'config', 'config.json'),
  };
}

/** Why the settings' texts send it past the Google account, or undefined. */
export function antigravityProblemIn(
  cli: string | undefined,
  shared: string | undefined,
): string | undefined {
  const provider =
    cli === undefined ? undefined : objectOf(cli)?.['modelProvider'];
  if (provider === 'gemini')
    return `Antigravity CLI is set up to use a Gemini API key, not your Google account (\`modelProvider\` in ~/.gemini/antigravity-cli/settings.json): remove that setting, ${SIGN_IN}`;
  if (typeof provider === 'string' && provider.trim())
    return `Antigravity CLI is set up to use the model provider ${provider.slice(0, 60)}, not your Google account (\`modelProvider\` in ~/.gemini/antigravity-cli/settings.json): remove that setting, ${SIGN_IN}`;
  const adc =
    shared === undefined
      ? undefined
      : fieldsOf(objectOf(shared), 'userSettings')['enableAdc'];
  if (adc === true)
    return `Antigravity is set up to sign in with Application Default Credentials and a Google Cloud project, not your Google account (\`enableAdc\` in ~/.gemini/config/config.json): turn that off, ${SIGN_IN}`;
  return undefined;
}

/**
 * Why a run must not start with how Antigravity CLI is set up to sign in,
 * in words for the user; undefined when it uses the user's Google account.
 */
export async function antigravitySignInProblem(where: {
  cwd: string;
  home: string;
}): Promise<string | undefined> {
  const files = antigravitySettingsFiles(where.home);
  const [cli, shared] = await Promise.all([
    readSmall(files.cli),
    readSmall(files.shared),
  ]);
  return antigravityProblemIn(cli, shared);
}
