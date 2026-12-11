import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  computeOperations,
  OperationKind,
} from 'electron-updater/out/differentialDownloader/downloadPlanBuilder.js';
import { z } from 'zod';
import { installerName } from './good-installer.ts';
import { fetchAsset, readCappedBytes, type Fetch } from './release-assets.ts';

/**
 * Partial updates: electron-updater downloads only the parts of the new
 * installer that differ from the installed build's, and copies the rest from
 * that build's installer. It needs three things next to each other:
 *
 * - `installer.exe` in its folder: every NSIS install copies its own
 *   installer there, so it is the installed build's.
 * - `current.blockmap` beside it: the installed build's blockmap. electron-
 *   updater would fetch it from the new release (it swaps the version in the
 *   file name but keeps the tag), which never has it, so Ariadne keeps a copy
 *   of its own (`keepInstalledBlockmap`) and puts it in place before each
 *   download (`useInstalledBlockmap`).
 * - the new build's `.blockmap`, published next to its installer by CI.
 *
 * Anything missing or not matching sends electron-updater back to the whole
 * installer by itself: the new file's sha512 is checked either way.
 */

/** The cached installer electron-updater starts a partial download from. */
const CACHED_INSTALLER = 'installer.exe';
/** The blockmap electron-updater reads for that installer. */
const CACHED_BLOCKMAP = 'current.blockmap';

// A real one for a 151 MB installer is about 170 KB, 7,600 blocks: these
// keep the main process's synchronous parse small.
const MAX_BLOCKMAP_BYTES = 2 * 1024 * 1024;
const MAX_BLOCKMAP_JSON_BYTES = 16 * 1024 * 1024;
const MAX_BLOCKS = 500_000;

const blockMapSchema = z.object({
  version: z.enum(['1', '2']),
  files: z
    .array(
      z
        .object({
          name: z.string(),
          offset: z.number().int().nonnegative(),
          checksums: z.array(z.string().max(128)).max(MAX_BLOCKS),
          sizes: z.array(z.number().int().positive()).max(MAX_BLOCKS),
        })
        .refine((file) => file.checksums.length === file.sizes.length),
    )
    .min(1),
});
type BlockMap = z.infer<typeof blockMapSchema>;

/** The blockmap CI publishes next to `version`'s installer. */
function blockmapName(version: string): string {
  return `${installerName(version)}.blockmap`;
}

/** `https://github.com/<owner>/<repo>/releases/download/build-N/<file>`. */
export function releaseFileUrl(
  feed: { owner: string; repo: string },
  version: string,
  file: string,
): string | undefined {
  const build = /^0\.1\.(\d+)$/.exec(version)?.[1];
  return build
    ? `https://github.com/${feed.owner}/${feed.repo}/releases/download/build-${build}/${file}`
    : undefined;
}

/**
 * Reads a gzipped blockmap, refusing anything that is not one or is too
 * large once unpacked.
 */
export function parseBlockmap(gzipped: Buffer): BlockMap | undefined {
  try {
    const json = gunzipSync(gzipped, {
      maxOutputLength: MAX_BLOCKMAP_JSON_BYTES,
    });
    const parsed = blockMapSchema.safeParse(JSON.parse(json.toString('utf8')));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Downloads `version`'s published blockmap, or undefined if it has none. */
export async function fetchBlockmap(options: {
  feed: { owner: string; repo: string };
  version: string;
  fetch: Fetch;
}): Promise<Buffer | undefined> {
  const url = releaseFileUrl(
    options.feed,
    options.version,
    blockmapName(options.version),
  );
  if (!url) return undefined;
  const response = await fetchAsset(options.fetch, url, {});
  if (!response.ok) return undefined;
  const bytes = await readCappedBytes(response, MAX_BLOCKMAP_BYTES);
  return parseBlockmap(bytes) ? bytes : undefined;
}

/**
 * Keeps the running build's blockmap in electron-updater's folder, fetched
 * from its release once, while that release still exists (CI keeps the three
 * newest). A build several releases behind can then still update partially.
 * Drops the copies kept for other builds. Resolves to whether one is kept.
 */
export async function keepInstalledBlockmap(options: {
  updaterDir: string;
  version: string;
  feed: { owner: string; repo: string };
  fetch: Fetch;
}): Promise<boolean> {
  const { updaterDir, version } = options;
  const name = blockmapName(version);
  const kept = join(updaterDir, name);
  if (!existsSync(kept)) {
    const bytes = await fetchBlockmap(options);
    if (!bytes) return false;
    mkdirSync(updaterDir, { recursive: true });
    writeFileSync(`${kept}.partial`, bytes);
    renameSync(`${kept}.partial`, kept);
  }
  for (const other of readdirSync(updaterDir)) {
    if (other === name || !/^Ariadne-Setup-.*\.blockmap/.test(other)) continue;
    rmSync(join(updaterDir, other), { force: true });
  }
  return true;
}

/**
 * Right before a download: puts the running build's blockmap where
 * electron-updater reads it. Without a kept copy, removes the one there,
 * which may describe a build that was downloaded but never installed.
 */
export function useInstalledBlockmap(updaterDir: string, version: string) {
  const kept = join(updaterDir, blockmapName(version));
  const cached = join(updaterDir, CACHED_BLOCKMAP);
  if (existsSync(kept)) copyFileSync(kept, cached);
  else rmSync(cached, { force: true });
}

/**
 * Bytes a partial download from the cached installer to the build `next`
 * (its blockmap, gzipped) would fetch, or undefined when it would download
 * the whole installer: no cached installer, no kept blockmap, or an
 * installer whose size does not match that blockmap.
 */
export function partialDownloadBytes(options: {
  updaterDir: string;
  version: string;
  next: Buffer;
}): number | undefined {
  const { updaterDir, version } = options;
  try {
    const old = parseBlockmap(
      readFileSync(join(updaterDir, blockmapName(version))),
    );
    const next = parseBlockmap(options.next);
    if (!old || !next) return undefined;
    // Only the size is compared: hashing 150 MB on each check costs too
    // much. A same-sized installer of another build (a CI re-run replaces
    // release files in place) fails electron-updater's sha512 check, which
    // then downloads the whole installer.
    const installer = statSync(join(updaterDir, CACHED_INSTALLER));
    if (installer.size !== fileSize(old)) return undefined;
    return downloadBytes(old, next);
  } catch {
    return undefined;
  }
}

/** The size of the file a blockmap describes. */
function fileSize(map: BlockMap): number {
  return Math.max(
    ...map.files.map(
      (file) => file.offset + file.sizes.reduce((sum, size) => sum + size, 0),
    ),
  );
}

/** What electron-updater's own plan downloads to turn `old` into `next`. */
export function downloadBytes(old: BlockMap, next: BlockMap): number {
  const quiet = { info() {}, warn() {}, error() {} };
  return computeOperations(old, next, quiet)
    .filter((operation) => operation.kind === OperationKind.DOWNLOAD)
    .reduce((sum, operation) => sum + operation.end - operation.start, 0);
}

interface PartialUpdatesOptions {
  /** electron-updater's folder, once known. */
  updaterDir: () => string | undefined;
  /** The running build. */
  version: string;
  feed: { owner: string; repo: string };
  fetch: Fetch;
}

/** Partial downloads for the running build, as the update flow uses them. */
export class PartialUpdates {
  readonly #options: PartialUpdatesOptions;
  /** The blockmap of the build on offer, fetched once per build. */
  #next: { version: string; blockmap: Promise<Buffer | undefined> } | undefined;

  constructor(options: PartialUpdatesOptions) {
    this.#options = options;
  }

  /** Keeping this build's blockmap, once started; dropped when it fails. */
  #kept: Promise<boolean> | undefined;

  /**
   * Keeps this build's blockmap for its updates. At launch, and again before
   * sizing or starting a download, so neither runs before it on the first
   * launch of a build; a failed try is tried again then.
   */
  keep(): Promise<boolean> {
    const updaterDir = this.#options.updaterDir();
    if (!updaterDir) return Promise.resolve(false);
    const kept = (this.#kept ??= keepInstalledBlockmap({
      ...this.#options,
      updaterDir,
    }).catch((error: unknown) => {
      console.warn("[updates] could not keep this build's blockmap", error);
      return false;
    }));
    void kept.then((done) => {
      if (!done && this.#kept === kept) this.#kept = undefined;
    });
    return kept;
  }

  /** Bytes a download of `version` fetches, when only what changed does. */
  async bytesFor(version: string): Promise<number | undefined> {
    const updaterDir = this.#options.updaterDir();
    if (!updaterDir) return undefined;
    await this.keep();
    if (this.#next?.version !== version) {
      const blockmap = fetchBlockmap({ ...this.#options, version });
      const next = { version, blockmap };
      this.#next = next;
      // A failed fetch, or a release whose blockmap is not up yet, is tried
      // again at the next check.
      const forget = () => {
        if (this.#next === next) this.#next = undefined;
      };
      void blockmap.then((bytes) => {
        if (!bytes) forget();
      }, forget);
    }
    const bytes = await this.#next.blockmap;
    return bytes
      ? partialDownloadBytes({
          updaterDir,
          version: this.#options.version,
          next: bytes,
        })
      : undefined;
  }

  /** Right before a download starts. */
  async prepare(): Promise<void> {
    const updaterDir = this.#options.updaterDir();
    if (!updaterDir) return;
    await this.keep();
    useInstalledBlockmap(updaterDir, this.#options.version);
  }
}
