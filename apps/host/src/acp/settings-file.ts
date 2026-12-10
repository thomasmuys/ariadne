import { open, stat } from 'node:fs/promises';

/**
 * Reading an ACP agent's settings files before a run starts it. These are
 * the user's files, or a project folder's, so they are read with care: only
 * small regular files, each within a few seconds, and JSON with comments
 * where the agent allows them (Gemini CLI does; Antigravity CLI's own
 * settings are strict JSON).
 */

/** Largest settings file read; the agents' own are a few kilobytes. */
const MAX_SETTINGS_BYTES = 1024 * 1024;
/** How long reading one file may take; a project folder can be a stale share. */
const READ_TIMEOUT_MS = 3_000;

/**
 * JSON with `//` and `/* *\/` comments taken out, as the agents allow in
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

/** Waits for `work`, answering undefined after `READ_TIMEOUT_MS`. */
export async function inTime<T>(work: Promise<T>): Promise<T | undefined> {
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
export function readSmall(path: string): Promise<string | undefined> {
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

/**
 * A settings file's JSON object, or undefined when it is missing, no
 * object, or cannot be read. Comments are allowed unless `strict`.
 */
export function objectOf(
  text: string,
  { strict = false }: { strict?: boolean } = {},
): Record<string, unknown> | undefined {
  let settings: unknown;
  try {
    settings = JSON.parse(strict ? text : withoutComments(text));
  } catch {
    return undefined;
  }
  return typeof settings === 'object' &&
    settings !== null &&
    !Array.isArray(settings)
    ? (settings as Record<string, unknown>)
    : undefined;
}

/** The field `key` of `value` when that is an object, else an empty one. */
export function fieldsOf(value: unknown, key: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return {};
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'object' && field !== null
    ? (field as Record<string, unknown>)
    : {};
}
