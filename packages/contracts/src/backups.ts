import { z } from 'zod';
import { NoParams } from './no-params.ts';

/** How many daily backups a backup folder keeps; older ones are removed. */
export const KEPT_BACKUPS = 7;

/**
 * How many copies of the workspace from before a restore Ariadne keeps;
 * older ones are deleted at the next start.
 */
export const KEPT_SET_ASIDE = 3;

/** The name of a backup file: one per day, `ariadne-2026-12-10.sqlite`. */
export const BackupName = z
  .string()
  .regex(/^ariadne-\d{4}-\d{2}-\d{2}\.sqlite$/, 'Not a backup file name');
export type BackupName = z.infer<typeof BackupName>;

/** One backup in the backup folder. */
export const Backup = z.object({
  name: BackupName,
  /** The day it is for, `2026-12-10`, in the host's time zone. */
  day: z.iso.date(),
  /** When it was written. */
  at: z.iso.datetime(),
  bytes: z.number().int().nonnegative(),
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
   * Replaces the workspace with a backup from the folder. The current data is
   * moved to `setAside` and the host restarts; clients reconnect and reload.
   */
  'backups.restore': {
    params: z.object({ name: BackupName }),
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
