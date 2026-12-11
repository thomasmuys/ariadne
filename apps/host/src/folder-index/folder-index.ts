import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import type { SearchRules } from '../project-files/left-out.ts';
import { RpcError } from '../rpc.ts';
import type {
  FolderIndexStatus,
  FromWorker,
  TextSearchResult,
  ToWorker,
  WorkerSettings,
} from './worker/protocol.ts';

export type { FolderIndexStatus, TextSearchResult } from './worker/protocol.ts';

/** How long a folder's last check serves searches before another runs. */
export const FOLDER_FRESH_MS = 30_000;
/** How long changes on disk must stop before the worker reads them. */
const QUIET_MS = 300;
/**
 * Whether Node watches a whole folder natively. On Linux its recursive
 * watch adds a watch per folder, too many for a large one, so folders
 * there are checked again on search instead.
 */
const WATCHES_NATIVELY =
  process.platform === 'win32' || process.platform === 'darwin';
/** The worker's rest after every few files read. */
const PAUSE_MS = 20;
/** Longest the host waits for the worker to answer. */
const ANSWER_TIMEOUT_MS = 30_000;
/** Times a worker that died is started again before giving up. */
const MAX_RESTARTS = 3;

/**
 * The worker's code: next to this module in the repository, and next to the
 * host's bundle (`main.mjs`) in the packaged app, which bundles it apart.
 */
const WORKER_URL = import.meta.url.endsWith('.ts')
  ? new URL('./worker/entry.ts', import.meta.url)
  : new URL('./folder-index-worker.mjs', import.meta.url);

type Ask = ToWorker extends infer M
  ? M extends { id: number }
    ? Omit<M, 'id'>
    : never
  : never;

interface Waiting {
  resolve: (answer: FromWorker) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export interface FolderIndexOptions {
  /** The folder for index files (`~/.ariadne/folder-index`); none keeps them in memory. */
  folder: string | undefined;
  freshMs?: number;
  pauseMs?: number;
  /** Watch folders for changes; on by default where Node does it natively. */
  watch?: boolean;
  quietMs?: number;
}

/**
 * The index of the text inside every linked folder. Reading and indexing
 * run in a worker thread with its own SQLite file per folder, so RPC calls
 * never wait on them; this side only passes messages.
 */
export class FolderIndex {
  readonly #settings: WorkerSettings;
  #worker: Worker | undefined;
  readonly #waiting = new Map<number, Waiting>();
  #nextId = 1;
  #folders: string[] = [];
  #rules: Record<string, SearchRules> = {};
  #restarts = 0;
  #closed = false;

  constructor(options: FolderIndexOptions) {
    this.#settings = {
      folder: options.folder,
      freshMs: options.freshMs ?? FOLDER_FRESH_MS,
      pauseMs: options.pauseMs ?? PAUSE_MS,
      watch: options.watch ?? WATCHES_NATIVELY,
      quietMs: options.quietMs ?? QUIET_MS,
    };
  }

  /**
   * Every folder some project links, with what search leaves out of each:
   * new ones are read, one whose rules changed is checked again, and the
   * index of one no project links any more is deleted.
   */
  track(
    folders: readonly string[],
    rules: ReadonlyMap<string, SearchRules> = new Map(),
  ): void {
    this.#folders = [...new Set(folders)];
    this.#rules = Object.fromEntries(
      this.#folders.flatMap((folder) => {
        const own = rules.get(folder);
        return own ? [[folder, own]] : [];
      }),
    );
    if (this.#closed) return;
    const { folder } = this.#settings;
    // With nothing linked and nothing indexed before, no thread is needed.
    const leftovers = folder !== undefined && existsSync(folder);
    if (this.#folders.length === 0 && !this.#worker && !leftovers) return;
    try {
      // A worker starting now is sent the folders as it starts.
      if (this.#worker) this.#post(this.#foldersMessage());
      else this.#start();
    } catch (error) {
      console.error('[host] the folder index could not start', error);
    }
  }

  /** Lines inside the files of `folders` that hold `query`. */
  async search(
    folders: readonly string[],
    query: string,
  ): Promise<TextSearchResult> {
    const answer = await this.#ask({
      type: 'search',
      folders: [...folders],
      query,
    });
    if (answer.type !== 'found')
      throw new RpcError('internal_error', 'Searching inside files failed.');
    return answer.result;
  }

  /** How far each folder's index is, and the space it takes on disk. */
  async status(folders: readonly string[]): Promise<FolderIndexStatus[]> {
    if (folders.length === 0) return [];
    const answer = await this.#ask({ type: 'status', folders: [...folders] });
    if (answer.type !== 'status')
      throw new RpcError('internal_error', 'The folder index did not answer.');
    return answer.folders;
  }

  /** Deletes a tracked folder's index and reads the folder from the start. */
  async readAgain(folder: string): Promise<void> {
    await this.#ask({ type: 'readAgain', folder });
  }

  /** Resolves once no folder is being read. */
  async settled(): Promise<void> {
    await this.#ask({ type: 'settled' });
  }

  /** Stops reading and closes every index file. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const worker = this.#worker;
    if (!worker) return;
    try {
      await this.#ask({ type: 'close' });
    } catch (error) {
      console.error('[host] the folder index did not close cleanly', error);
    }
    await worker.terminate();
  }

  #start(): Worker {
    if (this.#worker) return this.#worker;
    if (this.#closed) throw new RpcError('bad_request', 'Ariadne is closing.');
    if (this.#restarts > MAX_RESTARTS)
      throw new RpcError(
        'internal_error',
        'Search inside files stopped working. Restart Ariadne to try again.',
      );
    const worker = new Worker(WORKER_URL, { workerData: this.#settings });
    worker.on('message', (answer: FromWorker) => {
      this.#answer(answer);
    });
    worker.on('error', (error) => {
      console.error('[host] the folder index stopped', error);
      this.#lost(worker);
    });
    worker.on('exit', () => {
      this.#lost(worker);
    });
    // The host's own work keeps the process alive, never this thread.
    worker.unref();
    this.#worker = worker;
    // Sent even when empty, so index files of unlinked folders go.
    worker.postMessage(this.#foldersMessage());
    return worker;
  }

  #foldersMessage(): ToWorker {
    return { type: 'folders', folders: this.#folders, rules: this.#rules };
  }

  /** A worker that died: whoever waits hears so, and the next call starts another. */
  #lost(worker: Worker): void {
    if (this.#worker !== worker) return;
    this.#worker = undefined;
    if (!this.#closed) this.#restarts++;
    for (const [id, waiting] of this.#waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(
        new RpcError('internal_error', 'Search inside files stopped.'),
      );
      this.#waiting.delete(id);
    }
  }

  #answer(answer: FromWorker): void {
    const waiting = this.#waiting.get(answer.id);
    if (!waiting) return;
    this.#waiting.delete(answer.id);
    clearTimeout(waiting.timer);
    if (answer.type === 'failed')
      waiting.reject(new RpcError('internal_error', answer.message));
    else waiting.resolve(answer);
  }

  #post(message: ToWorker): void {
    this.#start().postMessage(message);
  }

  #ask(message: Ask): Promise<FromWorker> {
    return new Promise((resolve, reject) => {
      const worker = this.#start();
      const id = this.#nextId++;
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(
          new RpcError('internal_error', 'Search inside files timed out.'),
        );
      }, ANSWER_TIMEOUT_MS);
      this.#waiting.set(id, { resolve, reject, timer });
      worker.postMessage({ ...message, id } satisfies ToWorker);
    });
  }
}
