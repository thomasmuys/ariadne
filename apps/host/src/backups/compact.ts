import type { SharedFilesRestored } from '@ariadne/contracts';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { RpcError } from '../rpc.ts';
import { SHARED_TABLES } from './shared-files.ts';
import {
  restoreSharedFiles,
  type RestoreOptions,
} from './shared-files-restore.ts';

/** What the compacting thread is asked: the copy and the tables to drop. */
export interface CompactAsk {
  path: string;
  tables: readonly string[];
}

/**
 * The thread's code: next to this module in the repository, and next to
 * the host's bundle (`main.mjs`) in the packaged app, which bundles it apart.
 */
const WORKER_ENTRY = fileURLToPath(
  import.meta.url.endsWith('.ts')
    ? new URL('./compact-worker.ts', import.meta.url)
    : new URL('./backup-compact-worker.mjs', import.meta.url),
);

/**
 * Drops the shared files from the backup copy at `path`, so the live
 * workspace never carries them, and compacts it, in a worker thread
 * (`compact-worker.ts`). Rejects with what went wrong.
 */
function compactCopy(path: string): Promise<void> {
  const ask: CompactAsk = { path, tables: SHARED_TABLES };
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_ENTRY, {
      workerData: ask,
      // The host's own flags (Vitest's among them) are not for it.
      execArgv: [],
    });
    let settled = false;
    const end = (error?: Error) => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      if (error) reject(error);
      else resolve();
    };
    worker.on('message', (answer: { ok: boolean; error?: string }) =>
      end(answer.ok ? undefined : new Error(answer.error)),
    );
    worker.on('error', (error: unknown) =>
      end(error instanceof Error ? error : new Error(String(error))),
    );
    worker.on('exit', () => end(new Error('The compacting thread stopped.')));
  });
}

/**
 * The last step of staging a restore at `partial`: puts the shared files it
 * holds back (when `place` is given), tells `note` what came back (or
 * undefined for none), then drops them from the copy. Should that fail
 * after files came back, the error says so and where replaced files went.
 */
export async function finishStaging(
  partial: string,
  {
    place,
    keepIn,
    now,
    note,
  }: Omit<RestoreOptions, 'place'> & {
    place: RestoreOptions['place'] | undefined;
    note: (restored: SharedFilesRestored | undefined) => void;
  },
): Promise<void> {
  const restored =
    place === undefined
      ? undefined
      : await restoreSharedFiles(partial, { place, keepIn, now });
  note(restored);
  try {
    await compactCopy(partial);
  } catch (error) {
    if (restored === undefined) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new RpcError(
      'bad_request',
      `Could not finish the restore (${reason}). Its shared files were put back already${restored.keptIn === null ? '' : `; the files they replaced are in ${restored.keptIn}`}.`,
    );
  }
}

/** Scratch folders a backup works in, next to the workspace. */
const SCRATCH_PREFIX = 'backup-scratch-';

/**
 * A new scratch folder for a backup: next to the workspace file, since a
 * backup with shared files can be large and the system's temp folder may
 * live in memory, or in the temp folder for a workspace in memory. Folders
 * a crash left behind are removed first.
 */
export async function scratchFolder(
  databasePath: string | undefined,
): Promise<string> {
  const parent = databasePath === undefined ? tmpdir() : dirname(databasePath);
  if (databasePath !== undefined) {
    const old = await readdir(parent).catch(() => []);
    for (const name of old.filter((entry) => entry.startsWith(SCRATCH_PREFIX)))
      await rm(join(parent, name), { recursive: true, force: true }).catch(
        () => undefined,
      );
  }
  return mkdtemp(join(parent, SCRATCH_PREFIX));
}
