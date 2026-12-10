import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fieldsOf, inTime, objectOf, readSmall } from './settings-file.ts';

/**
 * Which sign-in Gemini CLI is set up to use. Gemini CLI keeps it in its
 * settings files (`security.auth.selectedType`), and reads an API key from
 * `.env` files too, so leaving key variables out of its environment is not
 * enough: a run checks the setting before it starts. Signed in with Google
 * but with no login saved, Gemini CLI would start a sign-in of its own when
 * it starts, so a run checks for the saved login too.
 */

/** Gemini CLI's name for signing in with a Google account. */
const GOOGLE_SIGN_IN = 'oauth-personal';

/** Where Gemini CLI saves a Google login: plain, or encrypted when asked. */
const LOGIN_FILES = ['oauth_creds.json', 'gemini-credentials.json'];

const SIGN_IN =
  'run `gemini` in a terminal, choose Sign in with Google (`/auth` changes it), then reply to try again.';

/** Gemini CLI's settings files, lowest precedence first. */
export function settingsFiles(
  cwd: string,
  home: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const system =
    platform === 'win32'
      ? 'C:\\ProgramData\\gemini-cli'
      : platform === 'darwin'
        ? '/Library/Application Support/GeminiCli'
        : '/etc/gemini-cli';
  return [
    env['GEMINI_CLI_SYSTEM_DEFAULTS_PATH'] ||
      join(system, 'system-defaults.json'),
    join(home, '.gemini', 'settings.json'),
    join(cwd, '.gemini', 'settings.json'),
    env['GEMINI_CLI_SYSTEM_SETTINGS_PATH'] || join(system, 'settings.json'),
  ];
}

/** What one settings file says about signing in, if anything. */
export function authOf(text: string): {
  selected?: string | undefined;
  enforced?: string | undefined;
} {
  const fields = objectOf(text);
  if (!fields) return {};
  const authFields = fieldsOf(fieldsOf(fields, 'security'), 'auth');
  const str = (value: unknown) =>
    typeof value === 'string' ? value : undefined;
  return {
    // Older versions kept it at the top level.
    selected:
      str(authFields['selectedType']) ?? str(fields['selectedAuthType']),
    enforced: str(authFields['enforcedType']),
  };
}

/** Whether Gemini CLI has a Google login saved in its folder. */
async function hasLogin(geminiHome: string): Promise<boolean> {
  for (const name of LOGIN_FILES) {
    const found = await inTime(
      stat(join(geminiHome, '.gemini', name)).then(
        (info) => info.isFile() && info.size > 0,
        () => false,
      ),
    );
    if (found) return true;
  }
  return false;
}

/**
 * Why a run must not start with how Gemini CLI is set up to sign in, in
 * words for the user; undefined when it signs in with a Google account.
 */
export async function geminiSignInProblem(where: {
  cwd: string;
  home: string;
  env?: NodeJS.ProcessEnv | undefined;
}): Promise<string | undefined> {
  const env = where.env ?? process.env;
  // Gemini CLI keeps its folder here instead, when this is set.
  const geminiHome = env['GEMINI_CLI_HOME'] || where.home;
  let selected: string | undefined;
  let enforced: string | undefined;
  for (const path of settingsFiles(
    where.cwd,
    geminiHome,
    process.platform,
    env,
  )) {
    const text = await readSmall(path);
    if (text === undefined) continue;
    const auth = authOf(text);
    selected = auth.selected ?? selected;
    enforced = auth.enforced ?? enforced;
  }
  const problem = signInWords(selected, enforced);
  if (problem !== undefined) return problem;
  return (await hasLogin(geminiHome))
    ? undefined
    : `Gemini CLI has no saved Google login: ${SIGN_IN}`;
}

/** The words for a sign-in setting; undefined when it is a Google account. */
export function signInWords(
  selected: string | undefined,
  enforced: string | undefined,
): string | undefined {
  const used = enforced ?? selected;
  if (used === GOOGLE_SIGN_IN) return undefined;
  if (used === undefined) return `Gemini CLI is not signed in: ${SIGN_IN}`;
  if (used === 'gemini-api-key')
    return `Gemini CLI is set up to use an API key, not your Google account: ${SIGN_IN}`;
  return `Gemini CLI is set up to sign in with ${used.slice(0, 60)}, not your Google account: ${SIGN_IN}`;
}

/**
 * The Google account Gemini CLI is signed in with, from the list of
 * accounts it keeps beside its login (`google_accounts.json`, no secret);
 * undefined when it names none.
 */
export async function geminiAccount(
  home: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  const geminiHome = env['GEMINI_CLI_HOME'] || home;
  const text = await readSmall(
    join(geminiHome, '.gemini', 'google_accounts.json'),
  );
  const active = text === undefined ? undefined : objectOf(text)?.['active'];
  return typeof active === 'string' ? active : undefined;
}
