import type { FolderIndexState } from '@ariadne/contracts';
import { rmSync } from 'node:fs';
import { lstat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateInside, timed } from '../../project-files/inside.ts';
import { filesOf } from '../../project-files/search.ts';
import { IndexFile, type KnownFile } from './index-file.ts';
import { readText } from './read-text.ts';

/** Files read between two rests. */
const PAUSE_EVERY = 50;

/** Where a folder's index lives, and how its reads are paced. */
export interface IndexedFolderOptions {
  /** The linked folder, as the project stores it. */
  folder: string;
  /** The index file, or `:memory:`. */
  file: string;
  pauseMs: number;
  now: () => number;
}

const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * One linked folder's index in the worker: brought up to date by `check`,
 * which reads only files whose size or modified time changed, and searched
 * by `candidates`. A read that stopped part way carries on at the next
 * check, since every file is kept as soon as it is read.
 */
export class IndexedFolder {
  readonly folder: string;
  readonly #options: IndexedFolderOptions;
  #file: IndexFile | undefined;
  /** The folder on disk, links followed, as the last check found it. */
  #real: string | undefined;
  #progress: { read: number; total: number } = { read: 0, total: 0 };
  #failed: string | undefined;
  #running: Promise<void> | undefined;
  #closed = false;
  /** When the last check started; 0 before the first. */
  checkedAt = 0;

  constructor(options: IndexedFolderOptions) {
    this.folder = options.folder;
    this.#options = options;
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

  /** Checks the folder, or joins the check already running. */
  check(): Promise<void> {
    if (this.#closed) return Promise.resolve();
    this.#running ??= this.#run().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  async #run(): Promise<void> {
    this.checkedAt = this.#options.now();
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
    const listed = await filesOf(realFolder);
    // A listing that failed outright must not empty the index.
    if (listed.cut && listed.files.length === 0)
      throw new Error(`${folder} could not be listed.`);
    if (this.#isClosed()) return;
    const index = this.#index();
    const known = index.known();
    const kept = new Set(listed.files);
    index.remove([...known.keys()].filter((path) => !kept.has(path)));
    this.#progress = { read: 0, total: listed.files.length };
    let read = 0;
    for (const within of listed.files) {
      if (this.#isClosed()) return;
      this.#progress.read++;
      if (await this.#update(realFolder, within, known.get(within))) {
        await yieldTurn();
        if (++read % PAUSE_EVERY === 0) await sleep(this.#options.pauseMs);
      }
    }
    if (!this.#isClosed()) index.markComplete();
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
    await this.#running;
    this.#file?.close();
    this.#file = undefined;
    if (deleteFile)
      await Promise.all(indexPaths(this.#options.file).map(rmQuietly));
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
