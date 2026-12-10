import { z } from 'zod';
import { NoParams } from './no-params.ts';

/** How many daily backups a backup folder keeps; older ones are removed. */
export const KEPT_BACKUPS = 7;

/**
 * How many copies of the workspace from before a restore Ariadne keeps;
 * older ones are deleted at the next start.
 */
export const KEPT_SET_ASIDE = 3;

/**
 * The name of a backup file: one per day, `ariadne-2026-12-10.sqlite`, or
 * `ariadne-2026-12-10.sqlite.enc` when it is encrypted with a passphrase.
 */
export const BackupName = z
  .string()
  .regex(
    /^ariadne-\d{4}-\d{2}-\d{2}\.sqlite(\.enc)?$/,
    'Not a backup file name',
  );
export type BackupName = z.infer<typeof BackupName>;

/** Whether a backup's name says it is encrypted. */
export function isEncryptedBackup(name: string): boolean {
  return name.endsWith('.enc');
}

/** The shortest passphrase Ariadne takes for encrypting backups. */
export const MIN_PASSPHRASE_LENGTH = 8;

/** A passphrase the user chooses for encrypting backups. */
export const BackupPassphrase = z
  .string()
  .min(
    MIN_PASSPHRASE_LENGTH,
    `Use at least ${MIN_PASSPHRASE_LENGTH} characters.`,
  )
  .max(1024);

/**
 * Whether new backups are encrypted: `off`, `on`, or `locked` when they
 * should be but the host has no passphrase (a new computer, a restored
 * workspace), so it makes none until the user enters it.
 */
export const BackupEncryption = z.enum(['off', 'on', 'locked']);
export type BackupEncryption = z.infer<typeof BackupEncryption>;

/** One backup in the backup folder. */
export const Backup = z.object({
  name: BackupName,
  /** The day it is for, `2026-12-10`, in the host's time zone. */
  day: z.iso.date(),
  /** When it was written. */
  at: z.iso.datetime(),
  bytes: z.number().int().nonnegative(),
  /** Encrypted with a passphrase: a restore needs it. */
  encrypted: z.boolean().default(false),
});
export type Backup = z.infer<typeof Backup>;

/** Where backups go, what is there and how the last attempt went. */
export const BackupStatus = z.object({
  /** The folder the user chose; null until they choose one. */
  folder: z.string().nullable(),
  /** Backups in the folder, newest first. */
  backups: z.array(Backup),
  /** A backup is being written now. */
  running: z.boolean(),
  /** Why the last backup, or reading the folder, failed; null when it worked. */
  problem: z.string().nullable(),
  /** Where a restore keeps the data it replaces; null for a workspace in memory. */
  setAsideFolder: z.string().nullable(),
  /** The copies kept in `setAsideFolder` and the space they take on disk. */
  setAside: z
    .object({
      count: z.number().int().nonnegative(),
      bytes: z.number().int().nonnegative(),
    })
    // An older host still running leaves it out.
    .default({ count: 0, bytes: 0 }),
  /** Whether new backups are encrypted with a passphrase. */
  encryption: BackupEncryption.default('off'),
});
export type BackupStatus = z.infer<typeof BackupStatus>;

export const BackupMethods = {
  /** The backup folder and the backups in it. */
  'backups.status': { params: NoParams, result: BackupStatus },
  /**
   * Chooses the folder daily backups go to: an absolute path to an existing
   * folder. Backs up at once if today has no backup there.
   */
  'backups.setFolder': {
    params: z.object({ folder: z.string().min(1).max(4096) }),
    result: BackupStatus,
  },
  /** Backs up now, replacing today's backup. Resolves once it is written. */
  'backups.run': { params: NoParams, result: BackupStatus },
  /**
   * Encrypts new backups with `passphrase`, or stops encrypting them with
   * null. The host keeps the passphrase in memory only: the desktop app
   * keeps it in the OS keychain and sends it again at every connect. Only
   * the desktop app's main process calls this.
   */
  'backups.setPassphrase': {
    params: z.object({ passphrase: BackupPassphrase.nullable() }),
    result: BackupStatus,
  },
  /**
   * Replaces the workspace with a backup from the folder. The current data is
   * moved to `setAside` and the host restarts; clients reconnect and reload.
   * An encrypted backup opens with `passphrase`, or else with the one the
   * host has.
   */
  'backups.restore': {
    params: z.object({
      name: BackupName,
      passphrase: z.string().min(1).max(1024).optional(),
    }),
    result: z.object({ setAside: z.string() }),
  },
} as const;

/** Events the host pushes about backups. */
export const BackupEvents = [
  /** The backup folder, its backups or the running state changed. */
  z.object({
    type: z.literal('event'),
    event: z.literal('backups.changed'),
    data: z.object({}),
  }),
] as const;
