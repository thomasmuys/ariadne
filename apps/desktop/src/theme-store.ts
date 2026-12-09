import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isThemeSource, type ThemeSource } from './theme.ts';

/**
 * The chosen theme, kept as JSON in the app's data folder. A missing or
 * unreadable file means Follow system.
 */
export class ThemeStore {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  get(): ThemeSource {
    try {
      const text = readFileSync(this.#file, 'utf8');
      if (text.length > 1024) return 'system';
      const data: unknown = JSON.parse(text);
      if (typeof data !== 'object' || data === null) return 'system';
      const { theme } = data as { theme?: unknown };
      return isThemeSource(theme) ? theme : 'system';
    } catch {
      return 'system';
    }
  }

  set(theme: ThemeSource): void {
    if (!isThemeSource(theme)) throw new Error('Not a theme');
    mkdirSync(dirname(this.#file), { recursive: true });
    // Write beside it and rename, so a crash never leaves half a file.
    const temporary = `${this.#file}.tmp`;
    writeFileSync(temporary, JSON.stringify({ theme }));
    renameSync(temporary, this.#file);
  }
}
