import { createHash } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  type WriteStream,
} from 'node:fs';
import {
  access,
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fetchAsset, readCapped, type Fetch } from './release-assets.ts';

/**
 * The installer of the last build that started well, kept so an update that
 * fails to start can put that build back (see `update-rollback.ts`). Only one
 * is kept, in a folder of its own outside the install folder.
 */

/** The installer's name, as CI publishes it (`artifactName` in electron-builder.yml). */
export function installerName(version: string): string {
  return `Ariadne-Setup-${version}.exe`;
}

/** The kept installer for `version`, or undefined when there is none. */
export function findGoodInstaller(
  dir: string,
  version: string,
): string | undefined {
  const path = join(dir, installerName(version));
  return existsSync(path) ? path : undefined;
}

/**
 * Once an updated build has proven itself: keeps the installer that installed
 * it (electron-updater's download in `pendingDir`) as the good one, drops the
 * older one and removes the download. Resolves to the kept path, if any.
 *
 * It runs in the main process right as the first window loads its lists, so
 * every step is asynchronous: copying the installer (about 150 MB, which
 * Windows Defender scans as it is written) took the main process away for
 * half a minute, and every host call of that first load timed out at once.
 */
export async function keepGoodInstaller(options: {
  pendingDir: string;
  goodDir: string;
  version: string;
  /**
   * Whether a download the user started is in use. The copy can take tens
   * of seconds, so a download of the next build may have begun in the same
   * folder meanwhile: it is left alone.
   */
  downloadInUse?: () => boolean;
}): Promise<string | undefined> {
  const { pendingDir, goodDir, version } = options;
  const downloadInUse = options.downloadInUse ?? (() => false);
  const name = installerName(version);
  let kept: string | undefined;
  try {
    const info = JSON.parse(
      await readFile(join(pendingDir, 'update-info.json'), 'utf8'),
    ) as { fileName?: unknown };
    // The download must be this build's installer, not a newer one.
    if (info.fileName === name && (await exists(join(pendingDir, name)))) {
      await mkdir(goodDir, { recursive: true });
      const partial = join(goodDir, `${name}.partial`);
      await copyFile(join(pendingDir, name), partial);
      await rename(partial, join(goodDir, name));
      kept = join(goodDir, name);
    }
  } catch (error) {
    console.warn('[updates] could not keep the installer', error);
  }
  if (kept) await dropOthers(goodDir, name);
  if (!downloadInUse()) {
    await rm(pendingDir, { recursive: true, force: true }).catch(
      (error: unknown) =>
        console.warn('[updates] could not remove the download', error),
    );
  }
  return kept;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Removes every file in `dir` except `keep`. */
async function dropOthers(dir: string, keep: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (name === keep) continue;
    // In use (a rollback runs it): left for a later launch.
    await rm(join(dir, name), { recursive: true, force: true }).catch(
      () => undefined,
    );
  }
}

const MAX_LISTING_BYTES = 1024 * 1024;
const MAX_YML_BYTES = 64 * 1024;
const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;

/**
 * Downloads the installer of `version` from its GitHub release, for a build
 * that was installed by hand and so has no download to keep. Checks it
 * against the release's `latest.yml`. Resolves to the kept path, or undefined
 * when the release is gone or anything does not match.
 */
export async function fetchGoodInstaller(options: {
  version: string;
  goodDir: string;
  owner: string;
  repo: string;
  fetch: Fetch;
}): Promise<string | undefined> {
  const { version, goodDir } = options;
  const build = /^0\.1\.(\d+)$/.exec(version)?.[1];
  if (!build) return undefined;
  const name = installerName(version);
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };
  const release = await options.fetch(
    `https://api.github.com/repos/${options.owner}/${options.repo}/releases/tags/build-${build}`,
    { headers },
  );
  if (!release.ok) return undefined;
  const listing = JSON.parse(await readCapped(release, MAX_LISTING_BYTES)) as {
    assets?: unknown;
  };
  const assets = Array.isArray(listing.assets) ? listing.assets : [];
  const asset = (wanted: string) => {
    const found = assets.find(
      (item): item is { name: string; url: string } =>
        typeof item === 'object' &&
        item !== null &&
        (item as { name?: unknown }).name === wanted &&
        typeof (item as { url?: unknown }).url === 'string' &&
        (item as { url: string }).url.startsWith('https://api.github.com/'),
    );
    return found?.url;
  };
  const ymlUrl = asset('latest.yml');
  const exeUrl = asset(name);
  if (!ymlUrl || !exeUrl) return undefined;
  const download = (url: string) =>
    fetchAsset(options.fetch, url, {
      ...headers,
      accept: 'application/octet-stream',
    });

  const yml = await download(ymlUrl);
  if (!yml.ok) return undefined;
  const expected = installerHash(await readCapped(yml, MAX_YML_BYTES), name);
  if (!expected) return undefined;

  const exe = await download(exeUrl);
  if (!exe.ok || !exe.body) return undefined;
  mkdirSync(goodDir, { recursive: true });
  const partial = join(goodDir, `${name}.partial`);
  const hash = createHash('sha512');
  const out = createWriteStream(partial);
  // A failed write rejects the next `write` below; the emitter still needs a
  // listener.
  out.on('error', () => undefined);
  let size = 0;
  try {
    for await (const chunk of exe.body as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_INSTALLER_BYTES) throw new Error('Installer too large');
      hash.update(chunk);
      await write(out, chunk);
    }
    await new Promise<void>((resolve, reject) =>
      out.end((error?: Error | null) => (error ? reject(error) : resolve())),
    );
    if (hash.digest('base64') !== expected) {
      throw new Error('The installer does not match its release');
    }
    renameSync(partial, join(goodDir, name));
  } catch (error) {
    out.destroy();
    rmSync(partial, { force: true });
    throw error;
  }
  await dropOthers(goodDir, name);
  return join(goodDir, name);
}

function write(out: WriteStream, chunk: Uint8Array): Promise<void> {
  return new Promise((resolve, reject) =>
    out.write(chunk, (error) => (error ? reject(error) : resolve())),
  );
}

/**
 * The sha512 `latest.yml` gives for installer `name`: the top-level `sha512`
 * when the top-level `path` is that installer.
 */
export function installerHash(yml: string, name: string): string | undefined {
  let path: string | undefined;
  let sha512: string | undefined;
  for (const line of yml.split(/\r?\n/)) {
    const match = /^(path|sha512):[ \t]*['"]?([^'"\s]+)['"]?[ \t]*$/.exec(line);
    if (!match) continue;
    if (match[1] === 'path') path = basename(match[2]!);
    else sha512 = match[2];
  }
  return path === name && sha512 && /^[A-Za-z0-9+/]+={0,2}$/.test(sha512)
    ? sha512
    : undefined;
}
