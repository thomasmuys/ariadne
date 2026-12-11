/** Most paths remembered either way; more are simply not remembered. */
const MAX_PATHS = 1000;

/** What the index knows after a whole check. */
export interface Listed {
  /** Whether the file at `within` was listed. */
  knows(within: string): boolean;
  /** Whether a listed file lies inside the folder at `within`. */
  holdsUnder(within: string): boolean;
}

/** The folders above `within`, the top one first. */
function foldersAbove(within: string): string[] {
  const folders: string[] = [];
  for (
    let cut = within.indexOf('/');
    cut >= 0;
    cut = within.indexOf('/', cut + 1)
  )
    folders.push(within.slice(0, cut));
  return folders;
}

/**
 * New paths a watch reported that a whole check then still did not list:
 * files Git ignores (a build's `dist/`, logs) or past the most a folder
 * lists. Their changes are dropped from then on, so a dev server writing
 * its output never asks for a whole check every 30 s. Each is remembered as
 * the top folder above it that holds no listed file, or as itself.
 */
export class UnlistedPaths {
  /** New paths seen since the last whole check. */
  readonly #seen = new Set<string>();
  readonly #dropped = new Set<string>();

  /** Notes a new path that is on disk, which a whole check will list or not. */
  saw(within: string): void {
    if (this.#seen.size < MAX_PATHS) this.#seen.add(within);
  }

  /**
   * After a whole check: paths it did not list are dropped from now on,
   * and dropped ones it now lists are watched again. `exists` tells a path
   * still on disk from one that came and went (an editor's temporary file).
   */
  async settle(
    listed: Listed,
    exists: (within: string) => Promise<boolean>,
  ): Promise<void> {
    for (const within of this.#dropped)
      if (listed.knows(within) || listed.holdsUnder(within))
        this.#dropped.delete(within);
    const seen = [...this.#seen];
    this.#seen.clear();
    for (const within of seen) {
      if (this.#dropped.size >= MAX_PATHS) return;
      if (listed.knows(within) || !(await exists(within))) continue;
      const top = foldersAbove(within).find(
        (folder) => !listed.holdsUnder(folder),
      );
      this.#dropped.add(top ?? within);
    }
  }

  /** Whether changes at `within` are dropped. */
  drops(within: string): boolean {
    if (this.#dropped.size === 0) return false;
    return (
      this.#dropped.has(within) ||
      foldersAbove(within).some((folder) => this.#dropped.has(folder))
    );
  }
}
