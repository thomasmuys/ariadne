import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BrowserProfile, SavedProfiles } from './profiles.ts';

/** Longest profiles file read, in characters; anything bigger was not written by the app. */
const MAX_FILE_CHARS = 16 * 1024;

/**
 * The user's browser profiles and where agents browse, kept as JSON in the
 * app's data folder. A missing or unreadable file means only the default
 * profile and agents' own; `ProfileList` checks every entry read.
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
    const { profiles, agentProfile } = (data ?? {}) as {
      profiles?: unknown;
      agentProfile?: unknown;
    };
    if (!Array.isArray(profiles)) return { profiles: [] };
    const valid = profiles.filter(
      (profile): profile is BrowserProfile =>
        typeof profile === 'object' &&
        profile !== null &&
        typeof (profile as BrowserProfile).id === 'string' &&
        typeof (profile as BrowserProfile).name === 'string',
    );
    return { profiles: valid, agentProfile };
  }

  save({ profiles, agentProfile }: SavedProfiles): void {
    mkdirSync(dirname(this.#file), { recursive: true });
    // Write beside it and rename, so a crash never leaves half a file.
    const temporary = `${this.#file}.tmp`;
    writeFileSync(temporary, JSON.stringify({ profiles, agentProfile }));
    renameSync(temporary, this.#file);
  }
}
