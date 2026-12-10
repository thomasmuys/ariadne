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
 * these settings before it starts. The Google login itself is in the
 * system keychain (Windows' Credential Manager), shared with the
 * Antigravity app, so it needs no check of its own: Antigravity CLI answers
 * that it needs a sign-in when it has none. Checked against agy 1.5.28.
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
 * Antigravity CLI's settings files: its own, in the home folder only (it
 * reads no project folder's copy), and the settings Antigravity's programs
 * share. Its home folder is the user's profile; it honours no variable
 * like Gemini CLI's `GEMINI_CLI_HOME`.
 */
export function antigravitySettingsFiles(home: string): {
  cli: string;
  shared: string;
} {
  return {
    cli: join(home, '.gemini', 'antigravity-cli', 'settings.json'),
    shared: join(home, '.gemini', 'config', 'config.json'),
  };
}

/**
 * Antigravity CLI's own settings. It reads them as strict JSON and starts
 * on its defaults, the Google account, when it cannot: a file with a
 * comment or a trailing comma sets nothing.
 */
function cliSettings(text: string | undefined): Record<string, unknown> {
  if (text === undefined) return {};
  try {
    const settings: unknown = JSON.parse(text);
    return typeof settings === 'object' &&
      settings !== null &&
      !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * The shared settings, or words for the user when the file is there but
 * cannot be read: how Antigravity reads it is not known, so a check that
 * cannot read it must not let a run through.
 */
function sharedSettings(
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
  cli: SettingsText,
  shared: SettingsText,
): string | undefined {
  const problem = providerProblem(
    cliSettings(cli.text)['modelProvider'],
    cli.name,
  );
  if (problem) return problem;
  const settings = sharedSettings(shared);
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
  home: string;
}): Promise<string | undefined> {
  const files = antigravitySettingsFiles(where.home);
  const [cli, shared] = await Promise.all([
    readSmall(files.cli),
    readSmall(files.shared),
  ]);
  return antigravityProblemIn(
    { name: '~/.gemini/antigravity-cli/settings.json', text: cli },
    { name: '~/.gemini/config/config.json', text: shared },
  );
}
