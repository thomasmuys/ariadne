import { join } from 'node:path';
import {
  isActive,
  type Download,
  type DownloadAction,
  type DownloadsState,
} from './downloads.ts';
import { freeFileName, isRunnable, safeFileName } from './download-files.ts';

/** Most downloads the list keeps; the oldest finished ones go first. */
export const MAX_LISTED = 100;
/** How often progress is sent to windows while files come in. */
export const PROGRESS_INTERVAL_MS = 250;

/** What the service uses of Electron's `DownloadItem`. */
export interface DownloadItemLike {
  getFilename(): string;
  getReceivedBytes(): number;
  getTotalBytes(): number;
  isPaused(): boolean;
  canResume(): boolean;
  resume(): void;
  setSavePath(path: string): void;
  cancel(): void;
  on(
    event: 'updated',
    listener: (event: unknown, state: 'progressing' | 'interrupted') => void,
  ): unknown;
  once(
    event: 'done',
    listener: (
      event: unknown,
      state: 'completed' | 'cancelled' | 'interrupted',
    ) => void,
  ): unknown;
}

/** Where new downloads go: the user's choice, or the system's Downloads folder. */
export interface DownloadFolder {
  folder: string;
  defaultFolder: boolean;
}

export interface DownloadServiceOptions {
  /** The folder new downloads go to. */
  folder(): DownloadFolder;
  /** Asks the user for another folder and keeps it; false when they cancel. */
  chooseFolder(): Promise<boolean>;
  /** Goes back to the system's Downloads folder. */
  resetFolder(): void;
  /** Makes the folder if it is missing; throws when it can't. */
  prepareFolder(folder: string): void;
  /** Whether a file or folder is at `path`. */
  exists(path: string): boolean;
  /** Opens a file in its app; resolves to an error message or ''. */
  openPath(path: string): Promise<string>;
  showItemInFolder(path: string): void;
  /**
   * Writes a new file the app made (a page saved as PDF), never over another;
   * throws when it can't, leaving no part of it behind.
   */
  writeFile(path: string, data: Uint8Array): Promise<void>;
  /** Sends the list to every window. */
  broadcast(state: DownloadsState): void;
  newId(): string;
}

interface Entry {
  download: Download;
  /** The page's download; none for a file the app writes itself. */
  item?: DownloadItemLike | undefined;
  path: string;
  /** A file the app made is being written: too late to cancel. */
  writing?: boolean;
}

const STOPPED =
  'The download stopped before it finished. Start it again from the page.';

/**
 * The files web pages download, saved straight to the downloads folder
 * under a name that never replaces another file. Keeps this session's list
 * for every window; paths stay here, so a window can only act on files
 * the browser saved.
 */
export class DownloadService {
  readonly #options: DownloadServiceOptions;
  /** Newest first. */
  #entries: Entry[] = [];
  /** Paths of downloads still coming in, which `exists` can't see yet. */
  readonly #pending = new Set<string>();
  #version = 0;
  /** A folder picker is open. */
  #choosing = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: DownloadServiceOptions) {
    this.#options = options;
  }

  state(): DownloadsState {
    return {
      version: this.#version,
      ...this.#options.folder(),
      downloads: this.#entries.map((entry) => ({ ...entry.download })),
    };
  }

  /**
   * Saves a file a page started downloading (Electron's `will-download`).
   * Must run before that event returns: the path is set synchronously.
   */
  start(item: DownloadItemLike): void {
    const entry = this.#place(item.getFilename(), item.getTotalBytes(), item);
    if (!entry) return;
    item.setSavePath(entry.path);
    item.on('updated', (_event, state) => {
      entry.download.received = item.getReceivedBytes();
      entry.download.total = Math.max(0, item.getTotalBytes());
      entry.download.status =
        state === 'interrupted' || item.isPaused() ? 'paused' : 'progressing';
      this.#sendSoon();
    });
    item.once('done', (_event, state) => {
      this.#pending.delete(entry.path);
      entry.download.received = item.getReceivedBytes();
      if (state === 'completed') {
        entry.download.total = entry.download.received;
        this.#finish(entry, 'done');
      } else if (state === 'cancelled') this.#finish(entry, 'cancelled');
      else this.#finish(entry, 'failed', STOPPED);
    });
  }

  /**
   * Saves a file the app makes (a page printed to PDF) to the downloads
   * folder, listed like a download while `make` runs. Cancel while it is
   * being made leaves no file. Resolves once it is saved or failed.
   */
  async save(name: string, make: () => Promise<Uint8Array>): Promise<void> {
    const entry = this.#place(name, 0);
    if (!entry) return;
    const { download } = entry;
    try {
      const data = await make().catch((error: unknown) => {
        const why = error instanceof Error ? ` ${error.message}` : '';
        throw new Error(`Could not save ${download.name}.${why}`);
      });
      if (download.status !== 'progressing') return;
      entry.writing = true;
      await this.#options.writeFile(entry.path, data).catch(() => {
        throw new Error(`Could not save ${download.name}.`);
      });
      download.received = data.byteLength;
      download.total = data.byteLength;
      this.#finish(entry, 'done');
    } catch (error) {
      // Cancelled or removed meanwhile: nothing more to say.
      if (download.status === 'progressing') {
        this.#finish(entry, 'failed', (error as Error).message);
      }
    } finally {
      entry.writing = false;
      this.#pending.delete(entry.path);
    }
  }

  /**
   * Lists a new file under a free name in the downloads folder; undefined
   * when the folder can't be made, which the list shows as failed.
   */
  #place(
    suggested: string,
    total: number,
    item?: DownloadItemLike,
  ): Entry | undefined {
    const { folder } = this.#options.folder();
    const name = safeFileName(suggested);
    const entry: Entry = {
      item,
      path: '',
      download: {
        id: this.#options.newId(),
        name,
        status: 'progressing',
        received: 0,
        total: Math.max(0, total),
        canOpen: !isRunnable(name),
      },
    };
    try {
      this.#options.prepareFolder(folder);
    } catch {
      item?.cancel();
      this.#add(entry);
      this.#finish(entry, 'failed', this.#unreachable(folder));
      return undefined;
    }
    const free = freeFileName(name, (candidate) => {
      const path = join(folder, candidate);
      return this.#pending.has(path) || this.#options.exists(path);
    });
    entry.path = join(folder, free);
    entry.download.name = free;
    entry.download.canOpen = !isRunnable(free);
    this.#pending.add(entry.path);
    this.#add(entry);
    return entry;
  }

  async act(action: DownloadAction): Promise<void> {
    if (action.type === 'clear') {
      this.#entries = this.#entries.filter((entry) => isActive(entry.download));
      this.#send();
      return;
    }
    if (action.type === 'choose-folder') {
      // One picker at a time, however many windows ask.
      if (this.#choosing) return;
      this.#choosing = true;
      try {
        if (await this.#options.chooseFolder()) this.#send();
      } finally {
        this.#choosing = false;
      }
      return;
    }
    if (action.type === 'default-folder') {
      this.#options.resetFolder();
      this.#send();
      return;
    }
    const entry = this.#entries.find(
      (candidate) => candidate.download.id === action.id,
    );
    if (!entry) throw new Error('That download is no longer in the list.');
    if (action.type === 'resume') {
      this.#resume(entry);
      return;
    }
    if (action.type === 'cancel' || action.type === 'remove') {
      this.#cancel(entry);
      if (action.type === 'remove') {
        this.#entries = this.#entries.filter((other) => other !== entry);
        this.#send();
      }
      return;
    }
    await this.#openOrShow(entry, action.type);
  }

  #resume(entry: Entry): void {
    if (entry.download.status !== 'paused') return;
    if (!entry.item?.canResume()) {
      throw new Error(
        `${entry.download.name} can't resume. Start it again from the page.`,
      );
    }
    entry.item.resume();
  }

  /** Stops a file on its way; one the app is making is never written. */
  #cancel(entry: Entry): void {
    if (!isActive(entry.download) || entry.writing) return;
    if (entry.item) entry.item.cancel();
    else this.#finish(entry, 'cancelled');
  }

  /** Stops sending; the app is quitting. */
  dispose(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  async #openOrShow(entry: Entry, type: 'open' | 'show'): Promise<void> {
    const { download, path } = entry;
    if (download.status !== 'done') {
      throw new Error('Only a finished download can be opened.');
    }
    if (!this.#options.exists(path)) {
      throw new Error(
        `${download.name} is no longer in its folder. It may have been moved or deleted.`,
      );
    }
    if (type === 'show' || !download.canOpen) {
      this.#options.showItemInFolder(path);
      return;
    }
    const error = await this.#options.openPath(path);
    if (error) throw new Error(`Could not open ${download.name}: ${error}`);
  }

  #unreachable(folder: string): string {
    return `Could not save to ${folder}. Choose another downloads folder in Settings > Browser.`;
  }

  #add(entry: Entry): void {
    this.#entries.unshift(entry);
    // Too many: drop the oldest finished ones; downloads on their way stay.
    let extra = this.#entries.length - MAX_LISTED;
    for (let at = this.#entries.length - 1; at >= 0 && extra > 0; at -= 1) {
      if (isActive(this.#entries[at]!.download)) continue;
      this.#entries.splice(at, 1);
      extra -= 1;
    }
    this.#send();
  }

  #finish(entry: Entry, status: Download['status'], error?: string): void {
    entry.download.status = status;
    if (error) entry.download.error = error;
    this.#send();
  }

  /** Progress comes many times a second: send it a few times a second. */
  #sendSoon(): void {
    this.#timer ??= setTimeout(() => this.#send(), PROGRESS_INTERVAL_MS);
  }

  #send(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#version += 1;
    this.#options.broadcast(this.state());
  }
}
