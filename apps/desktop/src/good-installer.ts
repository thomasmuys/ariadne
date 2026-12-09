import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  type WriteStream,
} from 'node:fs';
import { basename, join } from 'node:path';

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
 * older one and removes the download. Returns the kept path, if any.
 */
export function keepGoodInstaller(options: {
  pendingDir: string;
  goodDir: string;
  version: string;
}): string | undefined {
  const { pendingDir, goodDir, version } = options;
  const name = installerName(version);
  let kept: string | undefined;
  try {
    const info = JSON.parse(
      readFileSync(join(pendingDir, 'update-info.json'), 'utf8'),
    ) as { fileName?: unknown };
    // The download must be this build's installer, not a newer one.
    if (info.fileName === name && existsSync(join(pendingDir, name))) {
      mkdirSync(goodDir, { recursive: true });
      const partial = join(goodDir, `${name}.partial`);
      copyFileSync(join(pendingDir, name), partial);
      renameSync(partial, join(goodDir, name));
      kept = join(goodDir, name);
    }
  } catch (error) {
    console.warn('[updates] could not keep the installer', error);
  }
  if (kept) dropOthers(goodDir, name);
  rmSync(pendingDir, { recursive: true, force: true });
  return kept;
}

/** Removes every file in `dir` except `keep`. */
function dropOthers(dir: string, keep: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (name === keep) continue;
    try {
      rmSync(join(dir, name), { recursive: true, force: true });
    } catch {
      // In use (a rollback runs it): left for a later launch.
    }
  }
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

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
  token: string | undefined;
  fetch: Fetch;
}): Promise<string | undefined> {
  const { version, goodDir, token } = options;
  const build = /^0\.1\.(\d+)$/.exec(version)?.[1];
  if (!build) return undefined;
  const name = installerName(version);
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };
  if (token) headers.authorization = `Bearer ${token}`;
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
  dropOthers(goodDir, name);
  return join(goodDir, name);
}

/**
 * GitHub answers an asset request with a redirect to signed storage, which
 * refuses the GitHub token: follow it without the token.
 */
async function fetchAsset(
  fetch: Fetch,
  url: string,
  headers: Record<string, string>,
): Promise<Response> {
  const first = await fetch(url, { headers, redirect: 'manual' });
  const location = first.headers.get('location');
  if (first.status < 300 || first.status >= 400 || !location) return first;
  const target = new URL(location, url);
  if (target.protocol !== 'https:') return new Response(null, { status: 502 });
  return fetch(target.href, {
    headers: { accept: 'application/octet-stream' },
  });
}

function write(out: WriteStream, chunk: Uint8Array): Promise<void> {
  return new Promise((resolve, reject) =>
    out.write(chunk, (error) => (error ? reject(error) : resolve())),
  );
}

/** Reads a response body as text, refusing more than `max` bytes. */
async function readCapped(response: Response, max: number): Promise<string> {
  if (!response.body) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) throw new Error('Response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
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
