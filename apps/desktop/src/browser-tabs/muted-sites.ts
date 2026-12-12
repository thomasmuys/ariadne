import { siteOf } from './browser-state.ts';
import { readJsonFile, writeJsonFile } from '../json-file.ts';

/** As with zoom, remember the most recently muted sites. */
const MAX_SITES = 500;
const MAX_FILE_CHARS = 160 * 1024;

/** The hosts muted across every window and profile, independent of open tabs. */
export class MutedSites {
  readonly #file: string | undefined;
  readonly #sites = new Set<string>();
  readonly #listeners = new Set<(site: string) => void>();

  constructor(file?: string) {
    this.#file = file;
    if (!file) return;
    const saved = readJsonFile(file, MAX_FILE_CHARS);
    if (!Array.isArray(saved)) return;
    for (const host of saved.slice(-MAX_SITES)) {
      if (typeof host === 'string' && siteOf(`https://${host}/`) === host) {
        this.#sites.add(host);
      }
    }
  }

  has(site: string): boolean {
    return this.#sites.has(site);
  }

  onChange(listener: (site: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  set(site: string, muted: boolean): void {
    if (this.has(site) === muted) return;
    if (muted) this.#sites.add(site);
    else this.#sites.delete(site);
    for (const oldest of this.#sites) {
      if (this.#sites.size <= MAX_SITES) break;
      this.#sites.delete(oldest);
      for (const listener of this.#listeners) listener(oldest);
    }
    for (const listener of this.#listeners) listener(site);
    if (!this.#file) return;
    try {
      writeJsonFile(this.#file, [...this.#sites]);
    } catch (error) {
      // The rule still applies for this session.
      console.warn('Could not save muted sites', error);
    }
  }
}
