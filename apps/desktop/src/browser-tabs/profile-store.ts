import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BrowserProfile, SavedProfiles } from './profiles.ts';

/**
 * Longest profiles file read, in characters; anything bigger was not
 * written by the app. A full file (12 profiles, 50 site rules of 255
 * characters) is under 20 000.
 */
const MAX_FILE_CHARS = 64 * 1024;

/**
 * The user's browser profiles, where agents browse and the site rules for
 * links from other apps, kept as JSON in the app's data folder. A missing
 * or unreadable file means only the default profile and agents' own;
 * `ProfileList` checks every entry read.
 */
export class ProfileStore {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  load(): SavedProfiles {
    let data: unknown;
    try {
      const text = readFileSync(this.#file, 'utf8');
      if (text.length > MAX_FILE_CHARS) return { profiles: [] };
      data = JSON.parse(text);
    } catch {
      return { profiles: [] };
    }
    const { profiles, agentProfile, siteRules } = (data ?? {}) as {
      profiles?: unknown;
      agentProfile?: unknown;
      siteRules?: unknown;
    };
    if (!Array.isArray(profiles)) return { profiles: [] };
    const valid = profiles.filter(
      (profile): profile is BrowserProfile =>
        typeof profile === 'object' &&
        profile !== null &&
        typeof (profile as BrowserProfile).id === 'string' &&
        typeof (profile as BrowserProfile).name === 'string',
    );
    return { profiles: valid, agentProfile, siteRules };
  }

  save({ profiles, agentProfile, siteRules }: SavedProfiles): void {
    mkdirSync(dirname(this.#file), { recursive: true });
    // Write beside it and rename, so a crash never leaves half a file.
    const temporary = `${this.#file}.tmp`;
    writeFileSync(
      temporary,
      JSON.stringify({ profiles, agentProfile, siteRules }),
    );
    renameSync(temporary, this.#file);
  }
}
