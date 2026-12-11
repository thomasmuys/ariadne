import type { OutsideUsageStatus } from '@ariadne/contracts';
import { eq, sql } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { WorkspaceDb } from '../../db/index.ts';
import { projectFolders, workspaceMeta } from '../../db/schema.ts';
import { usageImportFiles } from '../../db/usage-schema.ts';
import type { UsageStore } from '../store.ts';
import { projectMatcher } from './project-match.ts';
import type {
  FileProgress,
  LogRoot,
  ScanAsk,
  ScanMessage,
} from './protocol.ts';

/** Where the choice to count use outside Ariadne is kept: `off` when off. */
const SETTING_KEY = 'usage.outside';

/** The longest one read of every log may take before it is given up on. */
const READ_MS = 10 * 60_000;

/**
 * The reader's code: next to this module in the repository, and next to
 * the host's bundle (`main.mjs`) in the packaged app, which bundles it apart.
 */
const WORKER_ENTRY = fileURLToPath(
  import.meta.url.endsWith('.ts')
    ? new URL('./worker.ts', import.meta.url)
    : new URL('./usage-logs-worker.mjs', import.meta.url),
);

export interface OutsideImportOptions {
  db: WorkspaceDb;
  usage: UsageStore;
  /** The sign-in folders to read, as they are now. */
  roots: () => LogRoot[];
  /** Hears the status whenever it changes. */
  onStatus?: (status: OutsideUsageStatus) => void;
  now?: () => Date;
  /** How long a read may take; tests set it small. */
  readMs?: number;
}

/**
 * Counts the AI tools' use from outside Ariadne: reads what the tools'
 * logs and databases on this computer gained since the last read, in a worker
 * thread, and keeps their turns as use from outside (`UsageStore`). How
 * far each file was read is kept, so a restart, or turning it off and on,
 * catches up from there. No sign-in or credential is ever read.
 */
export class OutsideImport {
  readonly #db: WorkspaceDb;
  readonly #usage: UsageStore;
  readonly #roots: () => LogRoot[];
  readonly #onStatus: (status: OutsideUsageStatus) => void;
  readonly #now: () => Date;
  readonly #readMs: number;
  #reading: Promise<void> | undefined;
  #worker: Worker | undefined;
  #readAt: string | null = null;
  #problem: string | null = null;
  #closed = false;

  constructor(options: OutsideImportOptions) {
    this.#db = options.db;
    this.#usage = options.usage;
    this.#roots = options.roots;
    this.#onStatus = options.onStatus ?? (() => undefined);
    this.#now = options.now ?? (() => new Date());
    this.#readMs = options.readMs ?? READ_MS;
  }

  /** Whether use outside Ariadne is counted: on unless turned off. */
  get on(): boolean {
    const row = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, SETTING_KEY))
      .get();
    return row?.value !== 'off';
  }

  status(): OutsideUsageStatus {
    const files = this.#db
      .select({
        files: sql<number>`count(*)`,
        skipped: sql<number>`coalesce(sum(${usageImportFiles.skipped}), 0)`,
      })
      .from(usageImportFiles)
      .get();
    return {
      on: this.on,
      files: files?.files ?? 0,
      skipped: files?.skipped ?? 0,
      readAt: this.#readAt,
      problem: this.#problem,
    };
  }

  /**
   * Turns counting on or off. Off stops a read on its way; what was read
   * stays, left out of every total. On reads the logs at once.
   */
  async setOn(on: boolean): Promise<OutsideUsageStatus> {
    const value = on ? 'on' : 'off';
    this.#db
      .insert(workspaceMeta)
      .values({ key: SETTING_KEY, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
    if (on) void this.read();
    else await this.#stop();
    // Every total changes: imported use shows or hides.
    this.#usage.announceSpent(this.#now().toISOString());
    return this.#announce();
  }

  /**
   * Reads every log once, unless it is off or a read is on its way (then
   * that one is waited for).
   */
  read(): Promise<void> {
    if (this.#closed || !this.on) return Promise.resolve();
    this.#reading ??= this.#readAll().finally(() => {
      this.#reading = undefined;
    });
    return this.#reading;
  }

  /** Reads every `everyMs`, the first time after `firstMs`. */
  every({ firstMs, everyMs }: { firstMs: number; everyMs: number }) {
    const tick = () => {
      void this.read();
      timer = setTimeout(tick, everyMs);
      timer.unref();
    };
    let timer = setTimeout(tick, firstMs);
    timer.unref();
    return () => clearTimeout(timer);
  }

  async close(): Promise<void> {
    this.#closed = true;
    await this.#stop();
  }

  async #stop(): Promise<void> {
    const reading = this.#reading;
    await this.#worker?.terminate();
    await reading;
  }

  async #readAll(): Promise<void> {
    const ask: ScanAsk = { roots: this.#roots(), known: this.#known() };
    const project = projectMatcher(
      this.#db
        .select({
          projectId: projectFolders.projectId,
          path: projectFolders.path,
        })
        .from(projectFolders)
        .all(),
    );
    const before = this.status();
    let added = 0;
    const problem = await this.#run(ask, (message) => {
      added += this.#keep(message, project);
    });
    if (this.#closed) return;
    this.#readAt = this.#now().toISOString();
    this.#problem = problem;
    if (added > 0) this.#usage.announceSpent(this.#readAt);
    const after = this.status();
    if (
      after.files !== before.files ||
      after.skipped !== before.skipped ||
      after.problem !== before.problem
    )
      this.#announce();
  }

  /** What was read of each file before. */
  #known(): FileProgress[] {
    return this.#db
      .select()
      .from(usageImportFiles)
      .all()
      .map((row) => ({
        path: row.path,
        offset: row.offset,
        size: row.size,
        mtimeMs: row.mtimeMs,
        state: parseState(row.state),
      }));
  }

  /**
   * Runs one read in a worker thread, handing on each part it sends.
   * Resolves with what went wrong, or null.
   */
  #run(
    ask: ScanAsk,
    keep: (message: Extract<ScanMessage, { type: 'file' }>) => void,
  ): Promise<string | null> {
    return new Promise((resolve) => {
      const worker = new Worker(WORKER_ENTRY, {
        workerData: ask,
        // The host's own flags (Vitest's among them) are not for it.
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: 256 },
      });
      this.#worker = worker;
      let settled = false;
      const end = (problem: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.#worker === worker) this.#worker = undefined;
        void worker.terminate();
        resolve(problem);
      };
      const timer = setTimeout(
        () => end('Reading the logs took too long; Ariadne tries again soon.'),
        this.#readMs,
      );
      worker.on('message', (message: ScanMessage) => {
        if (settled) return;
        if (message.type === 'done') {
          end(message.problem);
          return;
        }
        try {
          keep(message);
        } catch (error) {
          console.error('[usage] could not keep what a log told', error);
          end('Could not keep what the logs told; Ariadne tries again soon.');
        }
      });
      worker.on('error', (error) => {
        console.error('[usage] the log reader failed', error);
        end('The logs could not be read; Ariadne tries again soon.');
      });
      worker.on('exit', () => end(null));
      // A read on its way never keeps the host (or a test) alive.
      worker.unref();
    });
  }

  /** Keeps one part of a file: its turns and how far it was read. */
  #keep(
    {
      root,
      progress,
      turns,
      skipped,
      wholeFile,
    }: Extract<ScanMessage, { type: 'file' }>,
    project: (cwd: string | null) => string | null,
  ): number {
    return this.#db.transaction(() => {
      const added = this.#usage.addOutside(
        turns.map((turn) => ({
          tool: root.tool,
          at: turn.at,
          model: turn.model,
          connection: root.connection,
          projectId: project(turn.cwd),
          sessionId: turn.sessionId,
          requestId: turn.requestId,
          tokens: turn.tokens,
        })),
      );
      const values = {
        offset: progress.offset,
        size: progress.size,
        mtimeMs: progress.mtimeMs,
        state: progress.state && JSON.stringify(progress.state),
      };
      this.#db
        .insert(usageImportFiles)
        .values({ path: progress.path, ...values, skipped })
        .onConflictDoUpdate({
          target: usageImportFiles.path,
          set: {
            ...values,
            skipped: wholeFile
              ? skipped
              : sql`${usageImportFiles.skipped} + ${skipped}`,
          },
        })
        .run();
      return added;
    });
  }

  #announce(): OutsideUsageStatus {
    const status = this.status();
    try {
      this.#onStatus(status);
    } catch (error) {
      console.error('[usage] a status listener failed', error);
    }
    return status;
  }
}

/** A Codex reader's state as kept, or null when there is none to read. */
function parseState(text: string | null): FileProgress['state'] {
  if (text === null) return null;
  try {
    return JSON.parse(text) as FileProgress['state'];
  } catch {
    // Written by this class, so never broken; start the file's state over.
    return null;
  }
}
