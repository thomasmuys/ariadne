import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';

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

/** Largest settings file read; Gemini CLI's own are a few kilobytes. */
const MAX_SETTINGS_BYTES = 1024 * 1024;
/** How long reading one file may take; a project folder can be a stale share. */
const READ_TIMEOUT_MS = 3_000;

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

/**
 * JSON with `//` and `/* *\/` comments taken out, as Gemini CLI allows in
 * its settings. Strings are kept as they are.
 */
export function withoutComments(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      // Copy the string, escapes included, up to its closing quote.
      let end = i + 1;
      while (end < text.length && text[end] !== '"')
        end += text[end] === '\\' ? 2 : 1;
      out += text.slice(i, end + 1);
      i = end + 1;
    } else if (char === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += char;
      i += 1;
    }
  }
  return out;
}

/** What one settings file says about signing in, if anything. */
export function authOf(text: string): {
  selected?: string | undefined;
  enforced?: string | undefined;
} {
  let settings: unknown;
  try {
    settings = JSON.parse(withoutComments(text));
  } catch {
    return {}; // Gemini CLI would refuse it too, and say why.
  }
  if (typeof settings !== 'object' || settings === null) return {};
  const fields = settings as Record<string, unknown>;
  const security = fields['security'];
  const auth =
    typeof security === 'object' && security !== null
      ? (security as Record<string, unknown>)['auth']
      : undefined;
  const authFields =
    typeof auth === 'object' && auth !== null
      ? (auth as Record<string, unknown>)
      : {};
  const str = (value: unknown) =>
    typeof value === 'string' ? value : undefined;
  return {
    // Older versions kept it at the top level.
    selected:
      str(authFields['selectedType']) ?? str(fields['selectedAuthType']),
    enforced: str(authFields['enforcedType']),
  };
}

/** Waits for `work`, answering undefined after `READ_TIMEOUT_MS`. */
async function inTime<T>(work: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const answer = await Promise.race([
    work,
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), READ_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  return answer;
}

/**
 * A settings file's text, or undefined when it is missing, too large or
 * no regular file. A project folder is untrusted: its settings file may be
 * a link to a device or a pipe that never ends.
 */
function readSmall(path: string): Promise<string | undefined> {
  return inTime(
    (async () => {
      const info = await stat(path);
      if (!info.isFile() || info.size > MAX_SETTINGS_BYTES) return undefined;
      const file = await open(path, 'r');
      try {
        const buffer = Buffer.alloc(info.size + 1);
        const { bytesRead } = await file.read({ buffer, position: 0 });
        return bytesRead > info.size
          ? undefined
          : buffer.subarray(0, bytesRead).toString('utf8');
      } finally {
        await file.close();
      }
    })().catch(() => undefined),
  );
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
export async function geminiSignInProblem(
  where: { cwd: string; home: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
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
