/**
 * What crosses between the main process and windows about downloads. Pure:
 * the renderer imports its types, main parses what windows send.
 */

/** Where a download stands. */
export type DownloadStatus =
  'progressing' | 'paused' | 'done' | 'cancelled' | 'failed';

/** One file a web page sent, as the downloads list shows it. */
export interface Download {
  id: string;
  /** The file's name in the downloads folder. */
  name: string;
  status: DownloadStatus;
  /** Bytes received so far. */
  received: number;
  /** Bytes in the whole file, or 0 when the site didn't say. */
  total: number;
  /**
   * Whether Open may open it. False for programs and scripts, which only
   * show in their folder, so a page can't get one run with a click.
   */
  canOpen: boolean;
  /** Why it failed, for a failed download. */
  error?: string;
}

/** The downloads of this session, newest first, and where they go. */
export interface DownloadsState {
  /** Grows with every change, so a window keeps the newest. */
  version: number;
  /** The folder new downloads are saved to. */
  folder: string;
  /** Whether that is the system's Downloads folder, not one the user chose. */
  defaultFolder: boolean;
  downloads: Download[];
}

/** What a window asks of the downloads. */
export type DownloadAction =
  | { type: DownloadItemAction; id: string }
  /** Takes every finished download off the list; files stay on disk. */
  | { type: 'clear' }
  /** Asks the user for another folder for new downloads. */
  | { type: 'choose-folder' }
  /** Saves new downloads to the system's Downloads folder again. */
  | { type: 'default-folder' };

const ITEM_ACTIONS = ['open', 'show', 'resume', 'cancel', 'remove'] as const;
/** Actions on one download. */
export type DownloadItemAction = (typeof ITEM_ACTIONS)[number];
const PLAIN_ACTIONS = ['clear', 'choose-folder', 'default-folder'] as const;

const includes = <T extends string>(list: readonly T[], value: unknown) =>
  (list as readonly unknown[]).includes(value);

/** A window's message as a `DownloadAction`, or undefined when it is not one. */
export function parseDownloadAction(
  value: unknown,
): DownloadAction | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { type, id } = value as { type?: unknown; id?: unknown };
  if (includes(PLAIN_ACTIONS, type)) {
    return { type: type as (typeof PLAIN_ACTIONS)[number] };
  }
  if (!includes(ITEM_ACTIONS, type)) return undefined;
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) {
    return undefined;
  }
  return { type: type as DownloadItemAction, id };
}

/** Whether a download is still on its way (going or paused). */
export const isActive = (download: Download): boolean =>
  download.status === 'progressing' || download.status === 'paused';

/**
 * How far the downloads on their way are together, in whole percent, or
 * undefined when none is or a site didn't say how large its file is.
 */
export function overallPercent(
  downloads: readonly Download[],
): number | undefined {
  const active = downloads.filter(isActive);
  if (active.length === 0 || active.some((download) => download.total <= 0)) {
    return undefined;
  }
  const received = active.reduce((sum, download) => sum + download.received, 0);
  const total = active.reduce((sum, download) => sum + download.total, 0);
  return Math.min(99, Math.floor((received / total) * 100));
}
