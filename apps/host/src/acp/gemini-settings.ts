import { createHash } from 'node:crypto';
import { mkdtemp, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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

/** Where Gemini CLI keeps its system-wide files on `platform`. */
const systemFolder = (platform: NodeJS.Platform): string =>
  platform === 'win32'
    ? 'C:\\ProgramData\\gemini-cli'
    : platform === 'darwin'
      ? '/Library/Application Support/GeminiCli'
      : '/etc/gemini-cli';

/** Gemini CLI's system defaults file, its lowest settings layer. */
const defaultsFile = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv) =>
  env['GEMINI_CLI_SYSTEM_DEFAULTS_PATH'] ||
  join(systemFolder(platform), 'system-defaults.json');

/** Gemini CLI's settings files, lowest precedence first. */
export function settingsFiles(
  cwd: string,
  home: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const system = systemFolder(platform);
  return [
    defaultsFile(platform, env),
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

/** The context files Gemini CLI reads when its settings name none. */
const GEMINI_FILE = 'GEMINI.md';

/**
 * Gemini CLI's system defaults with AGENTS.md added to the context files
 * it reads (`context.fileName`), after the ones they name. Checked against
 * Gemini CLI's configuration docs on 2026-12-12: it reads GEMINI.md only,
 * `context.fileName` takes a list, and the system defaults file is the
 * lowest layer, so the user's and the project's own settings still win.
 */
export function withAgentsFile(
  defaults: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const context = fieldsOf(defaults ?? {}, 'context');
  const named = context['fileName'];
  const names = (
    Array.isArray(named) ? named : typeof named === 'string' ? [named] : []
  ).filter((name): name is string => typeof name === 'string');
  const files = names.length > 0 ? names : [GEMINI_FILE];
  return {
    ...defaults,
    context: {
      ...context,
      fileName: files.includes('AGENTS.md') ? files : [...files, 'AGENTS.md'],
    },
  };
}

let made: Promise<string> | undefined;

/**
 * A folder only this host writes to (made private, with a name no one can
 * guess), for the defaults files: one per host, made on first use.
 */
function ownFolder(): Promise<string> {
  made ??= mkdtemp(join(tmpdir(), 'ariadne-gemini-'));
  return made;
}

/**
 * The variables that make a Gemini CLI run follow AGENTS.md too: its
 * system defaults (the user's own, when there are any) with AGENTS.md
 * added, written to a file of Ariadne's that `GEMINI_CLI_SYSTEM_DEFAULTS_PATH`
 * points at. Nothing of the user's is changed.
 */
export async function geminiRunEnv(
  env: NodeJS.ProcessEnv,
  {
    platform = process.platform,
    folder = ownFolder,
  }: { platform?: NodeJS.Platform; folder?: () => Promise<string> } = {},
): Promise<Record<string, string>> {
  const own = await readSmall(defaultsFile(platform, env));
  const text = `${JSON.stringify(withAgentsFile(own === undefined ? undefined : objectOf(own)), null, 2)}\n`;
  // Named by what it holds, so runs that start together write the same file.
  const name = `system-defaults-${createHash('sha256').update(text).digest('hex').slice(0, 16)}.json`;
  // A temp cleaner may take the folder while the host runs for days: make
  // it again once, and else start the run without AGENTS.md.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const path = join(await folder(), name);
      await writeFile(path, text, 'utf8');
      return { GEMINI_CLI_SYSTEM_DEFAULTS_PATH: path };
    } catch {
      made = undefined;
    }
  }
  return {};
}
