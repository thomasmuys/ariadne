import { watch } from 'node:fs';
import { sep } from 'node:path';
import { HIDDEN_FOLDERS } from '../../project-files/listing.ts';

/** A running watch on one folder. */
export interface FolderWatchHandle {
  close(): void;
}

/**
 * Starts watching every file inside `folder`: `onChange` gets the changed
 * path relative to it (in the system's own separators), or undefined when
 * the system could not say which. Throws when the watch can't start.
 */
export type WatchFolder = (options: {
  folder: string;
  onChange: (name: string | undefined) => void;
  onError: (error: Error) => void;
}) => FolderWatchHandle;

/**
 * Node's own recursive watch. Native on Windows and macOS; on Linux Node
 * adds a watch per folder, too heavy for a large folder, so the host does
 * not use it there (see `FolderIndexOptions.watch`).
 */
export const watchNatively: WatchFolder = ({ folder, onChange, onError }) => {
  // Not persistent: a watch must never keep the worker alive.
  const watcher = watch(
    folder,
    { recursive: true, persistent: false },
    // Null when the system could not say which file changed.
    (_event, name) => {
      onChange(name ?? undefined);
    },
  );
  watcher.on('error', onError);
  return watcher;
};

/** A burst of changes, handed over at once. */
export interface ChangeBatch {
  /** Changed paths inside the folder, with `/`. */
  paths: string[];
  /** Too many changes, or ones the system could not name: check the whole folder. */
  whole: boolean;
}

export interface ChangeWatchOptions {
  watch: WatchFolder;
  /** How long changes must stop before a batch is handed over. */
  quietMs: number;
  /** Longest a change waits while others keep coming. */
  maxWaitMs: number;
  /** Paths (with `/`) whose changes don't matter, such as generated folders. */
  ignored: (within: string) => boolean;
  onBatch: (batch: ChangeBatch) => void;
}

/** More changed paths than this in one batch: check the whole folder instead. */
const MAX_MARKED = 1000;

/**
 * Watches one folder and gathers what changed into batches, so a burst
 * (a Git checkout, an agent writing many files) becomes one re-check.
 * Changes inside version-control folders and `ignored` ones are dropped.
 */
export class ChangeWatch {
  readonly #options: ChangeWatchOptions;
  #handle: FolderWatchHandle | undefined;
  /** The folder being watched, links followed. */
  #folder: string | undefined;
  #paths = new Set<string>();
  #whole = false;
  #quiet: NodeJS.Timeout | undefined;
  #due: NodeJS.Timeout | undefined;
  /** A watch that could not start is said once, not at every check. */
  #startFailed = false;

  constructor(options: ChangeWatchOptions) {
    this.#options = options;
  }

  /** Whether changes are being watched right now. */
  get watching(): boolean {
    return this.#handle !== undefined;
  }

  /**
   * Watches `folder` (links followed), unless it already is. False when the
   * watch could not start; the caller then checks the folder now and then.
   */
  start(folder: string): boolean {
    if (this.#handle && this.#folder === folder) return true;
    this.close();
    try {
      const handle = this.#options.watch({
        folder,
        onChange: (name) => {
          if (this.#handle === handle) this.#mark(name);
        },
        onError: (error) => {
          if (this.#handle !== handle) return;
          console.error(`[folder-index] stopped watching ${folder}`, error);
          // Whatever happened since the last batch is unknown.
          this.#mark(undefined);
          this.#drop();
        },
      });
      this.#handle = handle;
      this.#folder = folder;
      this.#startFailed = false;
      return true;
    } catch (error) {
      if (!this.#startFailed)
        console.error(`[folder-index] could not watch ${folder}`, error);
      this.#startFailed = true;
      return false;
    }
  }

  /** Stops watching and forgets changes not handed over yet. */
  close(): void {
    clearTimeout(this.#quiet);
    clearTimeout(this.#due);
    this.#quiet = this.#due = undefined;
    this.#paths.clear();
    this.#whole = false;
    this.#drop();
  }

  #drop(): void {
    const handle = this.#handle;
    this.#handle = undefined;
    this.#folder = undefined;
    try {
      handle?.close();
    } catch (error) {
      console.error('[folder-index] a watch did not close', error);
    }
  }

  #mark(name: string | undefined): void {
    if (name === undefined) {
      this.#whole = true;
      this.#paths.clear();
    } else {
      const within = sep === '/' ? name : name.split(sep).join('/');
      if (!within || this.#isIgnored(within)) return;
      // A whole check is coming: no need to remember single files.
      if (!this.#whole) this.#paths.add(within);
      if (this.#paths.size > MAX_MARKED) {
        this.#whole = true;
        this.#paths.clear();
      }
    }
    const { quietMs, maxWaitMs } = this.#options;
    clearTimeout(this.#quiet);
    this.#quiet = setTimeout(() => this.#flush(), quietMs);
    this.#due ??= setTimeout(() => this.#flush(), maxWaitMs);
  }

  #isIgnored(within: string): boolean {
    return (
      within.split('/').some((part) => HIDDEN_FOLDERS.has(part)) ||
      this.#options.ignored(within)
    );
  }

  #flush(): void {
    clearTimeout(this.#quiet);
    clearTimeout(this.#due);
    this.#quiet = this.#due = undefined;
    const batch = { paths: [...this.#paths], whole: this.#whole };
    this.#paths.clear();
    this.#whole = false;
    if (batch.whole || batch.paths.length > 0) this.#options.onBatch(batch);
  }
}
