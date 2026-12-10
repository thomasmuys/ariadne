import {
  type Backup,
  BackupName,
  type BackupStatus,
  KEPT_BACKUPS,
  localDay,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { copyFile, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { WorkspaceDb } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';
import {
  checkBackup,
  setAsideFolder,
  setAsideUsage,
  stagedRestorePath,
} from './restore.ts';
import { removeSecrets } from './secrets.ts';

const FOLDER_KEY = 'backups.folder';

export interface BackupsOptions {
  db: WorkspaceDb;
  /** Whether agents are at work, so a restore now would cut them off. */
  busy: () => boolean;
  /** Called whenever the status may have changed. */
  onChange: () => void;
  now?: () => Date;
}

/**
 * Daily copies of the workspace in a folder the user chooses, such as one on
 * a NAS, and restoring one of them. The workspace is a single SQLite file
 * (attachments included), so a backup is a consistent snapshot of it taken
 * with SQLite's online backup while the host keeps working, less the
 * calendar links (see `removeSecrets`). One file per day, the last
 * `KEPT_BACKUPS` days kept.
 */
export class Backups {
  readonly #db: WorkspaceDb;
  readonly #busy: () => boolean;
  readonly #onChange: () => void;
  readonly #now: () => Date;
  #running: Promise<void> | undefined;
  /** A check whether a backup is due, then any backup it starts. */
  #checking: Promise<void> | undefined;
  /** Restores being checked and copied next to the workspace. */
  #restoring = 0;
  #closed = false;
  #problem: string | null = null;

  constructor(options: BackupsOptions) {
    this.#db = options.db;
    this.#busy = options.busy;
    this.#onChange = options.onChange;
    this.#now = options.now ?? (() => new Date());
  }

  /** The workspace file, or undefined for one in memory. */
  get #databasePath(): string | undefined {
    const sqlite = this.#db.$client;
    return sqlite.memory ? undefined : sqlite.name;
  }

  /**
   * Whether a backup is being checked for or taken, or a restore prepared:
   * work that reads the whole workspace, which nothing should rewrite
   * meanwhile.
   */
  working(): boolean {
    return this.#inFlight() !== undefined || this.#restoring > 0;
  }

  folder(): string | null {
    const row = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, FOLDER_KEY))
      .get();
    return row?.value ?? null;
  }

  async status(): Promise<BackupStatus> {
    const databasePath = this.#databasePath;
    const setAside = databasePath
      ? await setAsideUsage(databasePath)
      : { count: 0, bytes: 0 };
    const folder = this.folder();
    const base = {
      folder,
      running: this.#running !== undefined,
      setAsideFolder: databasePath ? setAsideFolder(databasePath) : null,
      setAside,
    };
    if (folder === null) return { ...base, backups: [], problem: null };
    try {
      return {
        ...base,
        backups: await listBackups(folder),
        problem: this.#problem,
      };
    } catch (error) {
      return { ...base, backups: [], problem: readProblem(error) };
    }
  }

  /** Chooses the backup folder. */
  async setFolder(folder: string): Promise<BackupStatus> {
    this.#refuseIfClosed();
    await checkFolder(folder);
    this.#db
      .insert(workspaceMeta)
      .values({ key: FOLDER_KEY, value: folder })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value: folder } })
      .run();
    this.#problem = null;
    this.#onChange();
    // The first backup starts at once, so the choice shows it works.
    void this.backUpIfDue();
    return this.status();
  }

  /** Backs up now, replacing today's backup; waits for one already running. */
  async run(): Promise<BackupStatus> {
    const folder = this.folder();
    this.#refuseIfClosed();
    if (folder === null) {
      throw new RpcError('bad_request', 'Choose a backup folder first.');
    }
    await this.#idle();
    await this.#start(folder);
    if (this.#problem !== null)
      throw new RpcError('bad_request', this.#problem);
    return this.status();
  }

  /**
   * Backs up unless today already has a backup; with a check or backup
   * already in progress, waits for that one instead. Never throws.
   */
  async backUpIfDue(): Promise<void> {
    if (this.#closed) return;
    const inFlight = this.#inFlight();
    if (inFlight) return inFlight;
    const folder = this.folder();
    if (folder === null) return;
    // Tracked from the first await, so `close` also waits for a check that
    // has not started its backup yet.
    this.#checking = this.#backUpIfDue(folder).finally(() => {
      this.#checking = undefined;
    });
    await this.#checking;
  }

  async #backUpIfDue(folder: string): Promise<void> {
    const today = backupName(localDay(this.#now()));
    try {
      const backups = await listBackups(folder);
      if (backups.some((backup) => backup.name === today)) return;
    } catch {
      // `status` reports the folder it cannot read, and clears once it can.
      this.#onChange();
      return;
    }
    await this.#start(folder);
  }

  /** Checks the scheduled backup now and then every `everyMs`; returns a stop. */
  daily({
    firstMs,
    everyMs,
  }: {
    firstMs: number;
    everyMs: number;
  }): () => void {
    const check = () => void this.backUpIfDue();
    const first = setTimeout(check, firstMs);
    const every = setInterval(check, everyMs);
    first.unref();
    every.unref();
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }

  /**
   * Checks a backup and puts a copy where the next host start swaps it in.
   * Returns the folder the current data will be kept in.
   */
  async restore(name: BackupName): Promise<{ setAside: string }> {
    const databasePath = this.#databasePath;
    const folder = this.folder();
    if (databasePath === undefined || folder === null) {
      throw new RpcError(
        'bad_request',
        'There is no backup folder to restore from.',
      );
    }
    if (this.#busy()) {
      throw new RpcError(
        'bad_request',
        'Agents are working in the workspace. Restore once they finish.',
      );
    }
    this.#restoring += 1;
    try {
      await this.#idle();
      await this.#stage(join(folder, name), stagedRestorePath(databasePath));
    } finally {
      this.#restoring -= 1;
    }
    return { setAside: setAsideFolder(databasePath) };
  }

  /** Checks the backup at `from` and copies it to `staged`. */
  async #stage(from: string, staged: string): Promise<void> {
    const partial = `${staged}.partial`;
    try {
      await copyFile(from, partial);
      checkBackup(partial, this.#migrationCount());
      await rename(partial, staged);
    } catch (error) {
      await rm(partial, { force: true });
      if (error instanceof RpcError) throw error;
      throw new RpcError(
        'bad_request',
        `Could not read the backup: ${folderProblem(error)}`,
      );
    }
  }

  /**
   * Starts no more backups and waits for any check or backup in progress, so
   * the database can close.
   */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#idle();
  }

  /** Waits until no check or backup is in progress, including ones started meanwhile. */
  async #idle(): Promise<void> {
    for (let work = this.#inFlight(); work; work = this.#inFlight()) {
      await work;
    }
  }

  #inFlight(): Promise<void> | undefined {
    return this.#checking ?? this.#running;
  }

  #refuseIfClosed(): void {
    if (this.#closed) {
      throw new RpcError('bad_request', 'Ariadne is shutting down.');
    }
  }

  #migrationCount(): number {
    const count = this.#db.$client
      .prepare('SELECT count(*) FROM __drizzle_migrations')
      .pluck()
      .get();
    return typeof count === 'number' ? count : 0;
  }

  #start(folder: string): Promise<void> {
    this.#running ??= this.#write(folder).finally(() => {
      this.#running = undefined;
      this.#onChange();
    });
    this.#onChange();
    return this.#running;
  }

  async #write(folder: string): Promise<void> {
    const name = backupName(localDay(this.#now()));
    // SQLite writes the snapshot locally; a network folder only gets a plain
    // copy, and the old file is replaced only once the new one is complete.
    const partial = join(folder, `.${name}.partial`);
    let scratch: string | undefined;
    try {
      scratch = await mkdtemp(join(tmpdir(), 'ariadne-backup-'));
      const snapshot = join(scratch, name);
      await this.#db.$client.backup(snapshot).catch((error: unknown) => {
        throw new SnapshotError(error);
      });
      const clean = join(scratch, `clean-${name}`);
      try {
        removeSecrets(snapshot, clean);
      } catch (error) {
        throw new SnapshotError(error);
      }
      await copyFile(clean, partial);
      await rename(partial, join(folder, name));
      await prune(folder);
      this.#problem = null;
    } catch (error) {
      console.warn('[backups] backup failed', error);
      this.#problem =
        error instanceof SnapshotError
          ? `The last backup failed: could not take a snapshot on this computer (${error.message}).`
          : `The last backup failed: ${folderProblem(error)}`;
      await rm(partial, { force: true }).catch(() => undefined);
    } finally {
      if (scratch !== undefined) {
        await rm(scratch, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    }
  }
}

function backupName(day: string): string {
  return `ariadne-${day}.sqlite`;
}

/** The backups in `folder`, newest first. Other files are left alone. */
async function listBackups(folder: string): Promise<Backup[]> {
  const names = (await readdir(folder))
    .filter((name) => BackupName.safeParse(name).success)
    .sort()
    .reverse();
  const backups: Backup[] = [];
  for (const name of names) {
    // Removed meanwhile, or not a file: not a backup.
    const info = await stat(join(folder, name)).catch(() => undefined);
    if (!info?.isFile()) continue;
    backups.push({
      name,
      day: name.slice('ariadne-'.length, -'.sqlite'.length),
      at: info.mtime.toISOString(),
      bytes: info.size,
    });
  }
  return backups;
}

/** Half-written copies a crash left behind (see `#write`). */
const PARTIAL = /^\.ariadne-\d{4}-\d{2}-\d{2}\.sqlite\.partial$/;

/**
 * Removes all but the newest `KEPT_BACKUPS` backups, and copies left
 * half-written. Call only once no backup is being written.
 */
async function prune(folder: string): Promise<void> {
  const backups = await listBackups(folder);
  const partials = (await readdir(folder)).filter((name) => PARTIAL.test(name));
  for (const name of [
    ...backups.slice(KEPT_BACKUPS).map((backup) => backup.name),
    ...partials,
  ]) {
    await rm(join(folder, name), { force: true });
  }
}

/** Taking the snapshot failed: a problem on this computer, not the folder. */
class SnapshotError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

async function checkFolder(folder: string): Promise<void> {
  if (!isAbsolute(folder)) {
    throw new RpcError('bad_request', 'Choose a full folder path.');
  }
  const info = await stat(folder).catch(() => undefined);
  if (!info?.isDirectory()) {
    throw new RpcError('bad_request', 'That folder does not exist.');
  }
}

function readProblem(error: unknown): string {
  return `Could not read the backup folder: ${folderProblem(error)}`;
}

/** What went wrong with a folder or file, in words a user can act on. */
function folderProblem(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  switch (code) {
    case 'ENOENT':
      return 'the backup folder is missing or offline.';
    case 'EACCES':
    case 'EPERM':
      return 'Ariadne may not write to the backup folder.';
    case 'ENOSPC':
      return 'the backup folder is full.';
    default:
      return error instanceof Error ? error.message : String(error);
  }
}
