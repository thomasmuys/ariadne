import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Small settings files only: anything longer is not one of ours. */
const MAX_SETTINGS_CHARS = 1024;

/**
 * A small JSON settings file in the app's data folder, of at most `maxChars`.
 * Undefined when it is missing, too long or unreadable, so the caller's
 * default applies.
 */
export function readJsonFile(
  file: string,
  maxChars = MAX_SETTINGS_CHARS,
): unknown {
  try {
    const text = readFileSync(file, 'utf8');
    if (text.length > maxChars) return undefined;
    return JSON.parse(text) as unknown;
  } catch {
    // Missing or broken: the setting was never saved, so the default holds.
    return undefined;
  }
}

/** Writes `data` beside `file` and renames it, so a crash never leaves half a file. */
export function writeJsonFile(file: string, data: unknown): void {
  writeTextFile(file, JSON.stringify(data));
}

/** Writes `text` beside `file` and renames it, so a crash never leaves half a file. */
export function writeTextFile(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, file);
}
