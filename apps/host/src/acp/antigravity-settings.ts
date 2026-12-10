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

/** A settings file's text, and how a message names it. */
export interface SettingsText {
  name: string;
  /** Undefined when there is no such file. */
  text: string | undefined;
}

/**
 * Antigravity CLI's settings files: its own (the user's, and a project
 * folder's in case it reads one the way Gemini CLI does), and the settings
 * Antigravity's programs share.
 */
export function antigravitySettingsFiles(
  cwd: string,
  home: string,
): { cli: { name: string; path: string }[]; shared: string } {
  return {
    cli: [
      {
        name: '~/.gemini/antigravity-cli/settings.json',
        path: join(home, '.gemini', 'antigravity-cli', 'settings.json'),
      },
      {
        name: "the project folder's .gemini/antigravity-cli/settings.json",
        path: join(cwd, '.gemini', 'antigravity-cli', 'settings.json'),
      },
    ],
    shared: join(home, '.gemini', 'config', 'config.json'),
  };
}

/**
 * The settings in a file, or words for the user when it is there but cannot
 * be read: a check that cannot read a file must not let a run through.
 */
function settingsIn(
  file: SettingsText,
): Record<string, unknown> | string | undefined {
  if (file.text === undefined) return undefined;
  return (
    objectOf(file.text) ??
    `Ariadne could not read ${file.name} to check how Antigravity CLI signs in: fix the file or remove it, then reply to try again.`
  );
}

/** Why a `modelProvider` setting sends it past the Google account. */
function providerProblem(provider: unknown, name: string): string | undefined {
  if (provider === undefined || provider === null || provider === '')
    return undefined;
  const what =
    provider === 'gemini'
      ? 'a Gemini API key'
      : typeof provider === 'string'
        ? `the model provider ${provider.slice(0, 60)}`
        : 'another model provider';
  return `Antigravity CLI is set up to use ${what}, not your Google account (\`modelProvider\` in ${name}): remove that setting, ${ANTIGRAVITY_SIGN_IN}`;
}

/** Why the settings send it past the Google account, or undefined. */
export function antigravityProblemIn(
  cli: SettingsText[],
  shared: SettingsText,
): string | undefined {
  for (const file of cli) {
    const settings = settingsIn(file);
    if (typeof settings === 'string') return settings;
    const problem = providerProblem(settings?.['modelProvider'], file.name);
    if (problem) return problem;
  }
  const settings = settingsIn(shared);
  if (typeof settings === 'string') return settings;
  if (fieldsOf(settings, 'userSettings')['enableAdc'] === true)
    return `Antigravity is set up to sign in with Application Default Credentials and a Google Cloud project, not your Google account (\`enableAdc\` in ${shared.name}): turn that off, ${ANTIGRAVITY_SIGN_IN}`;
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
  const files = antigravitySettingsFiles(where.cwd, where.home);
  const [shared, ...cli] = await Promise.all([
    readSmall(files.shared),
    ...files.cli.map((file) => readSmall(file.path)),
  ]);
  return antigravityProblemIn(
    files.cli.map((file, index) => ({ name: file.name, text: cli[index] })),
    { name: '~/.gemini/config/config.json', text: shared },
  );
}
