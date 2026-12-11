import { sizeLabel } from '@ariadne/contracts';

/**
 * Whether an update fits on disk before it downloads: its size from the
 * release's `latest.yml`, roughly how much the install takes, and the free
 * space on the drives both go to. Kept free of Node so the update line can
 * use it; `update-space.ts` measures the real disk.
 */

/** What electron-updater reads from `latest.yml`. */
export interface UpdateInfoLike {
  version: string;
  /** Each file the release offers; the installer is the `.exe`. */
  files?: readonly { url?: string; size?: number }[];
}

/** What the update line shows about the update's size and the free space. */
export interface UpdateFit {
  /** Bytes of the whole installer: the room the download takes on disk. */
  size?: number;
  /**
   * Bytes a partial download fetches: only the parts that changed since the
   * installed build. Missing when the whole installer downloads.
   */
  partialSize?: number;
  /** Bytes the installed build takes, roughly: this build's own size. */
  installSize?: number;
  /** Whether there is room for the download and the install. */
  space?: 'ok' | 'short';
  /** "C:": the drive short of room, or the one drive both go to. */
  drive?: string;
  /** Bytes needed on that drive, margin included. Only when short. */
  needed?: number;
  /** Bytes free on that drive. Only when short. */
  free?: number;
}

const MB = 1024 * 1024;
/** Above this, a size in `latest.yml` is not believed. */
const MAX_SIZE = 16 * 1024 * MB;

/** The installer's size in bytes, if `latest.yml` gives a believable one. */
export function downloadSize(info: UpdateInfoLike): number | undefined {
  const files = info.files ?? [];
  const installer =
    files.find((file) => file.url?.toLowerCase().endsWith('.exe')) ?? files[0];
  return isSize(installer?.size) ? installer.size : undefined;
}

function isSize(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= MAX_SIZE
  );
}

/**
 * Room kept on top of what the update needs: the installer unpacks next to
 * what it replaces, and the disk keeps filling while it runs.
 */
export function spaceMargin(bytes: number): number {
  return Math.max(64 * MB, Math.ceil(bytes * 0.1));
}

/** "C:" for `C:\Users\…`, the share for a network path, "/" elsewhere. */
export function driveOf(path: string): string {
  // Updates are Windows-only; `\\?\C:\…` is still C:.
  const dir = path.replace(/^[\\/]{2}[?.][\\/]/, '');
  const letter = /^[a-z]:/i.exec(dir);
  if (letter) return letter[0].toUpperCase();
  const share = /^[\\/]{2}[^\\/]+[\\/][^\\/]+/.exec(dir);
  return share ? share[0].replaceAll('/', '\\').toUpperCase() : '/';
}

export interface MeasureOptions {
  info: UpdateInfoLike;
  /** The installer is on disk already: only the install needs room. */
  downloaded: boolean;
  /** Where the updater keeps its download. */
  downloadDir: string;
  /** The folder the app is installed in. */
  installDir: string;
  /**
   * Where the new build copies itself at its first start, so its background
   * service runs from outside the install folder (`host-runtime.ts`).
   */
  runtimeDir: string;
  /** Bytes this build takes installed, if it can be measured. */
  installedBytes(): Promise<number | undefined>;
  /** Bytes free on the drive that holds `dir`. */
  freeSpace(dir: string): Promise<number>;
  /**
   * Bytes the download fetches when only the changed parts download, or
   * undefined when the whole installer does.
   */
  partialBytes?(): Promise<number | undefined>;
}

/**
 * Sizes the update and checks that the download, the install and the
 * service's copy of it fit, each on its own drive or together on a shared
 * one, with a margin. Says nothing about space when it knows neither size.
 * Once downloaded, the download is on disk and no longer named.
 */
export async function measureUpdate(
  options: MeasureOptions,
): Promise<UpdateFit> {
  const size = downloadSize(options.info);
  const installSize = await options.installedBytes();
  const fit: UpdateFit = {
    ...(options.downloaded ? {} : await downloadSizes(size, options)),
    ...(installSize === undefined ? {} : { installSize }),
  };
  const needs = new Map<string, { dir: string; bytes: number }>();
  const need = (dir: string, bytes: number | undefined) => {
    if (!bytes) return;
    const drive = driveOf(dir);
    const before = needs.get(drive);
    needs.set(drive, {
      dir: before?.dir ?? dir,
      bytes: (before?.bytes ?? 0) + bytes,
    });
  };
  // A partial download still writes the whole installer.
  if (!options.downloaded) need(options.downloadDir, size);
  need(options.installDir, installSize);
  need(options.runtimeDir, installSize);
  if (needs.size === 0) return fit;
  for (const [drive, { dir, bytes }] of needs) {
    const needed = bytes + spaceMargin(bytes);
    const free = await options.freeSpace(dir);
    if (free < needed) return { ...fit, space: 'short', drive, needed, free };
  }
  // Name the drive only when both go to the same one.
  const [only] = needs.size === 1 ? needs.keys() : [];
  return { ...fit, space: 'ok', ...(only ? { drive: only } : {}) };
}

/** The installer's size, and what a partial download fetches if less. */
async function downloadSizes(
  size: number | undefined,
  options: Pick<MeasureOptions, 'partialBytes'>,
): Promise<Pick<UpdateFit, 'size' | 'partialSize'>> {
  if (size === undefined) return {};
  const partialSize = await options.partialBytes?.().catch(() => undefined);
  // Only worth saying when it saves something.
  return partialSize !== undefined && partialSize < size
    ? { size, partialSize }
    : { size };
}

/**
 * "85 MB download, about 310 MB installed. Enough free space on C:." Or
 * "4.1 MB download (only what changed)" for a partial download, and, short
 * of room, how much is needed and free. Empty when nothing is known.
 */
export function fitNote(fit: UpdateFit): string {
  const sizes = [
    fit.partialSize !== undefined
      ? `${sizeLabel(fit.partialSize)} download (only what changed)`
      : fit.size === undefined
        ? undefined
        : `${sizeLabel(fit.size)} download`,
    fit.installSize === undefined
      ? undefined
      : `${fit.size === undefined ? 'About' : 'about'} ${sizeLabel(fit.installSize)} installed`,
  ].filter((part) => part !== undefined);
  const on = fit.drive && fit.drive !== '/' ? ` on ${fit.drive}` : '';
  const sentences = sizes.length ? [`${sizes.join(', ')}.`] : [];
  if (fit.space === 'ok') sentences.push(`Enough free space${on}.`);
  if (
    fit.space === 'short' &&
    fit.needed !== undefined &&
    fit.free !== undefined
  ) {
    sentences.push(
      `Not enough free space: needs ${sizeLabel(fit.needed)}, ${sizeLabel(fit.free)} free${on}. Free up space, then check again.`,
    );
  }
  return sentences.join(' ');
}
