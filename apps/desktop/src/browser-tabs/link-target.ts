import { readJsonFile, writeJsonFile } from '../json-file.ts';

/**
 * Where web links clicked in Ariadne open (Settings › Browser): a new tab of
 * its own browser, or the computer's default browser.
 */
export type LinkTarget = 'ariadne' | 'system';

/** Ariadne's own tabs, unless the user chose otherwise. */
export const DEFAULT_LINK_TARGET: LinkTarget = 'ariadne';

export const isLinkTarget = (value: unknown): value is LinkTarget =>
  value === 'ariadne' || value === 'system';

/**
 * The chosen link target, kept as JSON in the app's data folder and read
 * once. A missing or unreadable file means the default.
 */
export class LinkTargetStore {
  readonly #file: string;
  #target: LinkTarget | undefined;

  constructor(file: string) {
    this.#file = file;
  }

  get(): LinkTarget {
    if (this.#target) return this.#target;
    const data = readJsonFile(this.#file);
    const target =
      typeof data === 'object' && data !== null
        ? (data as { target?: unknown }).target
        : undefined;
    this.#target = isLinkTarget(target) ? target : DEFAULT_LINK_TARGET;
    return this.#target;
  }

  /** Takes effect at once; throws when it could not be saved for next time. */
  set(target: LinkTarget): void {
    this.#target = target;
    writeJsonFile(this.#file, { target });
  }
}
