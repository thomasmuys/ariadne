import type { FolderIndexState } from '@ariadne/contracts';
import { rmSync } from 'node:fs';
import { lstat, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateInside, timed } from '../../project-files/inside.ts';
import {
  LeftOutFolders,
  sameRules,
  type SearchRules,
} from '../../project-files/left-out.ts';
import { filesOf } from '../../project-files/search.ts';
import { IndexFile, type KnownFile } from './index-file.ts';
import { readText } from './read-text.ts';
import { UnlistedPaths } from './unlisted.ts';
import { ChangeWatch, type ChangeBatch, type WatchFolder } from './watcher.ts';

/** Files read between two rests. */
const PAUSE_EVERY = 50;
/** Longest a change waits for a burst to end before it is read. */
const MAX_BATCH_WAIT_MS = 2000;
/**
 * How long a watched folder's last check serves searches: a safety net for
 * changes a watch missed or new files in folders it stopped watching.
 */
const WATCHED_FRESH_MS = 10 * 60_000;

/** Where a folder's index lives, and how its reads are paced. */
export interface IndexedFolderOptions {
  /** The linked folder, as the project stores it. */
  folder: string;
  /** What search leaves out of it. */
  rules: SearchRules;
  /** The index file, or `:memory:`. */
  file: string;
  pauseMs: number;
  now: () => number;
  /** How changes are watched; none checks the folder on search instead. */
  watch: WatchFolder | undefined;
  /** How long changes must stop before they are read. */
  quietMs: number;
  /** Shortest time between two whole checks a watch asks for. */
  freshMs: number;
  /** Queues a whole check of this folder behind the other folders' reads. */
  requestCheck: () => void;
}

const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * One linked folder's index in the worker: brought up to date by `check`,
 * which reads only files whose size or modified time changed, and searched
 * by `candidates`. A read that stopped part way carries on at the next
 * check, since every file is kept as soon as it is read. Where changes are
 * watched, a changed file is read again on its own; a new file or folder
 * asks for a whole check, at most once every `freshMs`.
 */
export class IndexedFolder {
  readonly folder: string;
  readonly #options: IndexedFolderOptions;
  #file: IndexFile | undefined;
  /** The folder on disk, links followed, as the last check found it. */
  #real: string | undefined;
  #progress: { read: number; total: number } = { read: 0, total: 0 };
  #failed: string | undefined;
  /** Checks and batches of changes run one after another on this chain. */
  #busy: Promise<void> = Promise.resolve();
  /** The whole check waiting or running, which a new one joins. */
  #checking: Promise<void> | undefined;
  readonly #changes: ChangeWatch | undefined;
  /** What is left out: the rules, and the markers the last listing held. */
  #leftOut: LeftOutFolders;
  readonly #unlisted = new UnlistedPaths();
  /** A whole check a watch asked for, waiting for `freshMs` to pass. */
  #checkLater: NodeJS.Timeout | undefined;
  #closed = false;
  /** When the last check ended; 0 before the first. */
  #checkedUntil = 0;

  constructor(options: IndexedFolderOptions) {
    this.folder = options.folder;
    this.#options = options;
    this.#leftOut = new LeftOutFolders(options.rules);
    const { watch, quietMs } = options;
    this.#changes = watch
      ? new ChangeWatch({
          watch,
          quietMs,
          maxWaitMs: Math.max(quietMs, MAX_BATCH_WAIT_MS),
          ignored: (within) => this.#ignores(within),
          onBatch: (batch) => {
            void this.#after(() => this.#apply(batch));
          },
        })
      : undefined;
  }

  get rules(): SearchRules {
    return this.#leftOut.rules;
  }

  /**
   * Follows new rules: what they leave out stops showing at once, and a
   * check soon drops it from the index or reads what they let in.
   */
  setRules(rules: SearchRules): void {
    if (sameRules(rules, this.rules)) return;
    this.#leftOut = this.#leftOut.withRules(rules);
    if (!this.#isClosed()) this.#options.requestCheck();
  }

  /** Whether changes on disk reach the index as they happen. */
  get watching(): boolean {
    return this.#changes?.watching ?? false;
  }

  /**
   * Whether a search should check the folder again: after `freshMs` when
   * changes are not watched, or the last check failed or never finished;
   * otherwise only after `WATCHED_FRESH_MS`. Counted from the end of the
   * last check, so a first read of several minutes is not followed at once
   * by a whole check of every file; never while a check waits or runs.
   */
  isStale(freshMs: number): boolean {
    if (this.#checking) return false;
    const age = this.#options.now() - this.#checkedUntil;
    if (age >= Math.max(freshMs, WATCHED_FRESH_MS)) return true;
    const trusted =
      this.watching &&
      this.#failed === undefined &&
      !this.#closed &&
      this.#index().complete;
    return !trusted && age >= freshMs;
  }

  /** Whether a change at `within` can't matter to the index. */
  #ignores(within: string): boolean {
    return (
      this.#leftOut.leavesOutFolder(within) ||
      this.#leftOut.leavesOut(within) ||
      this.#unlisted.drops(within)
    );
  }

  /** Runs `task` after every check and batch before it. */
  #after(task: () => Promise<void>): Promise<void> {
    const next = this.#busy.then(task);
    this.#busy = next.catch(() => {});
    return next;
  }

  /** The index, opened at first use; a damaged file is made again. */
  #index(): IndexFile {
    if (this.#file) return this.#file;
    try {
      this.#file = new IndexFile(this.#options.file);
    } catch {
      this.#forget();
      this.#file = new IndexFile(this.#options.file);
    }
    return this.#file;
  }

  state(): FolderIndexState {
    const { folder } = this;
    if (this.#failed) return { folder, state: 'failed', message: this.#failed };
    const index = this.#index();
    const { files, leftOut } = index.counts();
    if (index.complete) return { folder, state: 'ready', files, leftOut };
    return { folder, state: 'reading', ...this.#progress, leftOut };
  }

  /** Checks the folder, or joins the check already waiting or running. */
  check(): Promise<void> {
    if (this.#closed) return Promise.resolve();
    this.#checking ??= this.#after(() => this.#run()).finally(() => {
      this.#checking = undefined;
    });
    return this.#checking;
  }

  /** Reads the files a watch saw change; anything new asks for a whole check. */
  async #apply({ paths, whole }: ChangeBatch): Promise<void> {
    const real = this.#real;
    if (this.#isClosed() || real === undefined) return;
    let wholeCheck = whole;
    try {
      const index = this.#index();
      for (const within of paths) {
        if (this.#isClosed()) return;
        // The rules may have changed since: the first listing ended.
        if (this.#ignores(within)) continue;
        const known = index.knownFile(within);
        if (!known)
          wholeCheck = (await this.#isNew(real, within)) || wholeCheck;
        else if (await this.#update(real, within, known)) await yieldTurn();
      }
    } catch (error) {
      console.error(`[folder-index] could not read changes in ${real}`, error);
      wholeCheck = true;
    }
    if (wholeCheck) this.#checkSoon();
  }

  /**
   * Whether a path the index doesn't know as a file needs a whole check: a
   * folder that went held known files, and anything new on disk (a file, a
   * folder moved in). A folder that holds known files is no news: Windows
   * reports one when a file inside it changes, and that file has its own.
   */
  async #isNew(real: string, within: string): Promise<boolean> {
    const index = this.#index();
    const info = await this.#info(real, within);
    if (!info) return index.holdsUnder(within);
    if (info.isDirectory() && index.holdsUnder(within)) return false;
    this.#unlisted.saw(within);
    return true;
  }

  #info(real: string, within: string) {
    const path = join(real, ...within.split('/'));
    return timed(lstat(path), path).catch(() => undefined);
  }

  /**
   * A whole check, once `freshMs` passed since the last one ended: a file
   * made during a long first read must not start another at once.
   */
  #checkSoon(): void {
    if (this.#isClosed() || this.#checkLater) return;
    const { freshMs, now, requestCheck } = this.#options;
    const wait = Math.max(0, this.#checkedUntil + freshMs - now());
    this.#checkLater = setTimeout(() => {
      this.#checkLater = undefined;
      if (!this.#isClosed()) requestCheck();
    }, wait);
  }

  async #run(): Promise<void> {
    try {
      await this.#refresh();
      this.#failed = undefined;
    } catch (error) {
      this.#failed =
        error instanceof Error
          ? error.message
          : 'The folder could not be read.';
      if (isDamaged(error)) this.#forget();
    }
    this.#checkedUntil = this.#options.now();
  }

  /** Closes and deletes a damaged index file, so the next check makes it again. */
  #forget(): void {
    try {
      this.#file?.close();
    } catch {
      // Closing a damaged file may fail too; it is deleted either way.
    }
    this.#file = undefined;
    for (const path of indexPaths(this.#options.file))
      rmSync(path, { force: true });
  }

  /** Read through a call: it changes while a check awaits the disk. */
  #isClosed(): boolean {
    return this.#closed;
  }

  /** Where the folder is on disk, links followed, or undefined. */
  async #locate(): Promise<string | undefined> {
    try {
      const { realFolder } = await locateInside(this.folder, [this.folder]);
      return realFolder;
    } catch {
      return undefined;
    }
  }

  async #refresh(): Promise<void> {
    const { folder } = this;
    const { realFolder } = await locateInside(folder, [folder]);
    this.#real = realFolder;
    // Watched before listing, so nothing changed meanwhile is missed.
    if (!this.#isClosed()) this.#changes?.start(realFolder);
    const listed = await filesOf(realFolder, this.rules);
    // A listing that failed outright must not empty the index.
    if (listed.cut && listed.files.length === 0)
      throw new Error(`${folder} could not be listed.`);
    if (this.#isClosed()) return;
    // Rules that changed meanwhile apply now; a check they asked for follows.
    this.#leftOut = listed.leftOut.withRules(this.rules);
    const index = this.#index();
    const known = index.known();
    const kept = new Set(listed.files);
    index.remove([...known.keys()].filter((path) => !kept.has(path)));
    this.#progress = { read: 0, total: listed.files.length };
    let read = 0;
    // Files read between two rests are written in one transaction: a
    // commit per file costs the index far more work and disk writes.
    index.begin();
    try {
      for (const within of listed.files) {
        // Closing keeps what was read: the next start carries on from there.
        if (this.#isClosed()) break;
        this.#progress.read++;
        // Rules changed during a long read: what they leave out waits for the next check.
        if (this.#leftOut.leavesOut(within)) continue;
        if (await this.#update(realFolder, within, known.get(within))) {
          await yieldTurn();
          if (++read % PAUSE_EVERY === 0) {
            index.commit();
            await sleep(this.#options.pauseMs);
            index.begin();
          }
        }
      }
    } catch (error) {
      index.rollback();
      throw error;
    }
    index.commit();
    if (this.#isClosed()) return;
    index.markComplete();
    await this.#unlisted.settle(
      {
        knows: (within) => index.knownFile(within) !== undefined,
        holdsUnder: (within) => index.holdsUnder(within),
      },
      async (within) => (await this.#info(realFolder, within)) !== undefined,
    );
  }

  /** Reads one file again if it changed; true when it was read. */
  async #update(
    realFolder: string,
    within: string,
    known: KnownFile | undefined,
  ): Promise<boolean> {
    const path = join(realFolder, ...within.split('/'));
    const info = await timed(lstat(path), path).catch(() => undefined);
    if (
      info?.isFile() &&
      known?.size === info.size &&
      known.mtime === info.mtimeMs
    )
      return false;
    const text = info?.isFile() ? await readText(path, realFolder) : undefined;
    if (this.#isClosed()) return false;
    if (text) this.#index().put(within, text);
    else if (known) this.#index().remove([within]);
    return text !== undefined;
  }

  /**
   * Stops reading and closes the index; with `deleteFile`, deletes its file
   * too (the folder was unlinked).
   */
  async close({ deleteFile }: { deleteFile: boolean }): Promise<void> {
    this.#closed = true;
    this.#changes?.close();
    clearTimeout(this.#checkLater);
    this.#checkLater = undefined;
    await this.#busy;
    this.#file?.close();
    this.#file = undefined;
    if (deleteFile)
      await Promise.all(indexPaths(this.#options.file).map(rmQuietly));
  }

  /** The space the index file takes on disk, with its WAL files. */
  async diskBytes(): Promise<number> {
    const sizes = await Promise.all(
      indexPaths(this.#options.file).map((path) =>
        stat(path).then(
          (info) => info.size,
          () => 0,
        ),
      ),
    );
    return sizes.reduce((sum, size) => sum + size, 0);
  }

  /**
   * Files that may hold `query`, as their place on disk and inside the
   * folder; empty while the folder can't be found.
   */
  async candidates(
    query: string,
    limit: number,
  ): Promise<{ path: string; within: string; realFolder: string }[]> {
    const real = this.#real ?? (await this.#locate());
    if (real === undefined || this.#isClosed()) return [];
    return this.#index()
      .candidates(query, limit)
      .filter((within) => !this.#leftOut.leavesOut(within))
      .map((within) => ({
        path: join(real, ...within.split('/')),
        within,
        realFolder: real,
      }));
  }
}

/** Whether SQLite found the index file damaged. */
function isDamaged(error: unknown): boolean {
  const code =
    error instanceof Error && 'code' in error ? String(error.code) : '';
  return code.startsWith('SQLITE_CORRUPT') || code === 'SQLITE_NOTADB';
}

/** An index file with its WAL files. */
function indexPaths(file: string): string[] {
  return file === ':memory:' ? [] : [file, `${file}-wal`, `${file}-shm`];
}

/** Deletes a file; one that won't go is tried again at the next start. */
export async function rmQuietly(path: string): Promise<void> {
  await rm(path, { force: true }).catch(() => {});
}
