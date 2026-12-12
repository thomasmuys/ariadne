import {
  type Backup,
  type BackupEncryption,
  BackupName,
  type BackupStatus,
  isEncryptedBackup,
  KEPT_BACKUPS,
  localDay,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { copyFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { WorkspaceDb } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';
import {
  checkBackup,
  ENCRYPT_KEY,
  setAsideFilesFolder,
  setAsideFolder,
  setAsideUsage,
  stagedRestorePath,
} from './restore.ts';
import {
  DamagedBackup,
  decryptFile,
  encryptFile,
  type ScryptCost,
  WrongPassphrase,
} from './encryption.ts';
import { finishStaging, scratchFolder } from './compact.ts';
import { removeSecrets } from './secrets.ts';
import {
  addSharedFiles,
  BackupStopped,
  SHARED_FILES_KEY,
  SHARED_RESTORED_KEY,
  SHARED_SUMMARY_KEY,
  sharedFilesStatus,
} from './shared-files.ts';
import type { RestoreOptions } from './shared-files-restore.ts';

const FOLDER_KEY = 'backups.folder';

const LOCKED_PROBLEM =
  'Backups are encrypted, and this computer does not have the passphrase. Enter it under Encrypt backups to keep backing up.';

export interface BackupsOptions {
  db: WorkspaceDb;
  /** Whether agents are at work, so a restore now would cut them off. */
  busy: () => boolean;
  /** Called whenever the status may have changed. */
  onChange: () => void;
  now?: () => Date;
  /** scrypt's cost for new encrypted backups; tests make it cheap. */
  cost?: ScryptCost;
  /**
   * Where a restore puts back a shared folder (`SharedFolders.restorePlace`);
   * without it a restore leaves shared files out.
   */
  placeSharedFolder?: RestoreOptions['place'] | undefined;
}

/**
 * Daily copies of the workspace in a folder the user chooses, such as one on
 * a NAS, and restoring one of them. The workspace is a single SQLite file
 * (attachments included), so a backup is a consistent snapshot of it taken
 * with SQLite's online backup while the host keeps working, less the
 * calendar links (see `removeSecrets`), and encrypted with a passphrase
 * when the user set one (see `encryption.ts`). One file per day, the last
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
  /** The passphrase for new backups, in memory only (see `ENCRYPT_KEY`). */
  #passphrase: string | undefined;
  readonly #cost: ScryptCost | undefined;
  readonly #place: RestoreOptions['place'] | undefined;

  constructor(options: BackupsOptions) {
    this.#db = options.db;
    this.#busy = options.busy;
    this.#onChange = options.onChange;
    this.#now = options.now ?? (() => new Date());
    this.#cost = options.cost;
    this.#place = options.placeSharedFolder;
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
    return this.#meta(FOLDER_KEY);
  }

  encryption(): BackupEncryption {
    if (this.#meta(ENCRYPT_KEY) !== 'on') return 'off';
    return this.#passphrase === undefined ? 'locked' : 'on';
  }

  #meta(key: string): string | null {
    const row = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, key))
      .get();
    return row?.value ?? null;
  }

  #setMeta(key: string, value: string | null): void {
    if (value === null) {
      this.#db.delete(workspaceMeta).where(eq(workspaceMeta.key, key)).run();
      return;
    }
    this.#db
      .insert(workspaceMeta)
      .values({ key, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
  }

  async status(): Promise<BackupStatus> {
    const databasePath = this.#databasePath;
    const setAside = databasePath
      ? await setAsideUsage(databasePath)
      : { count: 0, bytes: 0 };
    const folder = this.folder();
    const base = {
      folder,
      encryption: this.encryption(),
      sharedFiles: sharedFilesStatus((key) => this.#meta(key)),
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
    this.#setMeta(FOLDER_KEY, folder);
    this.#problem = null;
    this.#onChange();
    // The first backup starts at once, so the choice shows it works.
    void this.backUpIfDue();
    return this.status();
  }

  /** Whether backups take each project's shared folder from the next one on. */
  setSharedFiles(on: boolean): Promise<BackupStatus> {
    this.#refuseIfClosed();
    this.#setMeta(SHARED_FILES_KEY, on ? null : 'off');
    this.#onChange();
    return this.status();
  }

  /**
   * Encrypts new backups with `passphrase` from now on, or stops with null.
   * Backups already in the folder stay as they are. The desktop app sends
   * the passphrase again at every connect, which also unlocks a host that
   * started without it.
   */
  setPassphrase(passphrase: string | null): Promise<BackupStatus> {
    this.#refuseIfClosed();
    // The user turned encryption on or chose a new passphrase, as opposed
    // to the app handing over the one it keeps (at every connect).
    const chosen =
      passphrase !== null &&
      this.encryption() !== 'locked' &&
      passphrase !== this.#passphrase;
    this.#setMeta(ENCRYPT_KEY, passphrase === null ? null : 'on');
    this.#passphrase = passphrase ?? undefined;
    this.#onChange();
    const folder = this.folder();
    // Today's backup again, so no plain one, or one under the old
    // passphrase, stays the newest.
    if (chosen && folder !== null) this.#again(folder);
    // A backup skipped while the passphrase was missing goes now.
    else void this.backUpIfDue();
    return this.status();
  }

  /** Writes today's backup again once the work in flight is done. */
  #again(folder: string): void {
    const before = this.#inFlight();
    const again: Promise<void> = (async () => {
      await before;
      await this.#start(folder);
    })().finally(() => {
      if (this.#checking === again) this.#checking = undefined;
    });
    this.#checking = again;
  }

  /** Backs up now, replacing today's backup; waits for one already running. */
  async run(): Promise<BackupStatus> {
    const folder = this.folder();
    this.#refuseIfClosed();
    if (folder === null) {
      throw new RpcError('bad_request', 'Choose a backup folder first.');
    }
    if (this.encryption() === 'locked')
      throw new RpcError('bad_request', LOCKED_PROBLEM);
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
    const checking: Promise<void> = this.#backUpIfDue(folder).finally(() => {
      // `#again` may have taken over meanwhile: leave its work tracked.
      if (this.#checking === checking) this.#checking = undefined;
    });
    this.#checking = checking;
    await checking;
  }

  async #backUpIfDue(folder: string): Promise<void> {
    const today = localDay(this.#now());
    try {
      const backups = await listBackups(folder);
      if (backups.some((backup) => backup.day === today)) return;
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
  async restore(
    name: BackupName,
    passphrase?: string,
  ): Promise<{ setAside: string }> {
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
      await this.#stage(
        join(folder, name),
        stagedRestorePath(databasePath),
        passphrase,
        setAsideFilesFolder(databasePath, this.#now()),
      );
    } finally {
      this.#restoring -= 1;
    }
    return { setAside: setAsideFolder(databasePath) };
  }

  /**
   * Checks the backup at `from` and copies it to `staged`, decrypting it
   * with `passphrase` or the host's own when it is encrypted, and puts the
   * shared files it holds back (files they replace go to `keepIn`).
   */
  async #stage(
    from: string,
    staged: string,
    passphrase: string | undefined,
    keepIn: string,
  ): Promise<void> {
    const partial = `${staged}.partial`;
    try {
      await this.#readBackup(from, partial, passphrase);
      checkBackup(partial, this.#migrationCount());
      await finishStaging(partial, {
        place: this.#place,
        keepIn,
        now: this.#now(),
        // In the live workspace, which the next start carries over, so it
        // holds even should the rest fail.
        note: (restored) =>
          this.#setMeta(
            SHARED_RESTORED_KEY,
            restored ? JSON.stringify(restored) : null,
          ),
      });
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

  /** Copies the backup at `path` to `target`, decrypting it if it is encrypted. */
  async #readBackup(
    path: string,
    target: string,
    entered: string | undefined,
  ): Promise<void> {
    if (!isEncryptedBackup(path)) {
      await copyFile(path, target);
      return;
    }
    const passphrase = entered ?? this.#passphrase;
    if (passphrase === undefined) {
      throw new RpcError(
        'bad_request',
        'This backup is encrypted. Enter its passphrase to restore it.',
      );
    }
    try {
      await decryptFile(path, target, passphrase);
    } catch (error) {
      if (error instanceof WrongPassphrase) {
        throw new RpcError(
          'bad_request',
          entered === undefined
            ? 'The passphrase on this computer does not open this backup. Enter the one it was made with.'
            : 'That passphrase does not open this backup.',
        );
      }
      if (error instanceof DamagedBackup) {
        console.warn('[backups] encrypted backup check failed', error.message);
        throw new RpcError(
          'bad_request',
          'This backup is damaged or is not an Ariadne workspace.',
        );
      }
      throw error;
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
    // Never a plain backup in place of an encrypted one: wait for the
    // passphrase. The status says so through `encryption`.
    if (this.encryption() === 'locked') return Promise.resolve();
    this.#running ??= this.#write(folder).finally(() => {
      this.#running = undefined;
      this.#onChange();
    });
    this.#onChange();
    return this.#running;
  }

  async #write(folder: string): Promise<void> {
    // Read once: the whole backup uses the passphrase it started with.
    const passphrase = this.#passphrase;
    const day = localDay(this.#now());
    const name = backupName(day, passphrase !== undefined);
    // SQLite writes the snapshot locally; a network folder only gets a plain
    // copy, and the old file is replaced only once the new one is complete.
    const partial = join(folder, `.${name}.partial`);
    let scratch: string | undefined;
    try {
      scratch = await scratchFolder(this.#databasePath);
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
      const shared =
        this.#meta(SHARED_FILES_KEY) === 'off'
          ? null
          : await addSharedFiles(clean, {
              now: this.#now(),
              stopped: () => this.#closed,
            }).catch((error: unknown) => {
              throw error instanceof BackupStopped
                ? error
                : new SnapshotError(error);
            });
      if (passphrase === undefined) await copyFile(clean, partial);
      else await encryptFile(clean, partial, passphrase, this.#cost);
      await rename(partial, join(folder, name));
      // Today's backup in the other form, from before encryption changed.
      // Best effort: should it stay, the next backup removes it.
      await rm(join(folder, backupName(day, passphrase === undefined)), {
        force: true,
      }).catch(() => undefined);
      await prune(folder);
      this.#setMeta(
        SHARED_SUMMARY_KEY,
        shared === null ? null : JSON.stringify(shared),
      );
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

function backupName(day: string, encrypted: boolean): string {
  return `ariadne-${day}.sqlite${encrypted ? '.enc' : ''}`;
}

const BACKUP_DAY = /^ariadne-(\d{4}-\d{2}-\d{2})\./;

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
      day: BACKUP_DAY.exec(name)?.[1] ?? '',
      at: info.mtime.toISOString(),
      bytes: info.size,
      encrypted: isEncryptedBackup(name),
    });
  }
  return backups;
}

/** Half-written copies a crash left behind (see `#write`). */
const PARTIAL = /^\.ariadne-\d{4}-\d{2}-\d{2}\.sqlite(\.enc)?\.partial$/;

/**
 * Removes all but the newest `KEPT_BACKUPS` backups, and copies left
 * half-written. Call only once no backup is being written.
 */
async function prune(folder: string): Promise<void> {
  const backups = await listBackups(folder);
  const partials = (await readdir(folder)).filter((name) => PARTIAL.test(name));
  // Counted by day: a day left with a plain and an encrypted file takes one slot.
  const days = [...new Set(backups.map((backup) => backup.day))];
  const kept = new Set(days.slice(0, KEPT_BACKUPS));
  for (const name of [
    ...backups
      .filter((backup) => !kept.has(backup.day))
      .map((backup) => backup.name),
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
