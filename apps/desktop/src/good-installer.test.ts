import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchGoodInstaller,
  findGoodInstaller,
  installerHash,
  keepGoodInstaller,
} from './good-installer.ts';

let dir: string;
let pendingDir: string;
let goodDir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-good-'));
  pendingDir = join(dir, 'pending');
  goodDir = join(dir, 'good');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function download(version: string, fileName = `Ariadne-Setup-${version}.exe`) {
  mkdirSync(pendingDir, { recursive: true });
  writeFileSync(join(pendingDir, fileName), `installer ${version}`);
  writeFileSync(
    join(pendingDir, 'update-info.json'),
    JSON.stringify({ fileName, sha512: 'x' }),
  );
}

describe('keepGoodInstaller', () => {
  it('keeps the installer of the build that proved itself, and only that one', async () => {
    mkdirSync(goodDir);
    writeFileSync(join(goodDir, 'Ariadne-Setup-0.1.89.exe'), 'old');
    download('0.1.92');
    const kept = await keepGoodInstaller({
      pendingDir,
      goodDir,
      version: '0.1.92',
    });
    expect(kept).toBe(join(goodDir, 'Ariadne-Setup-0.1.92.exe'));
    expect(readFileSync(kept!, 'utf8')).toBe('installer 0.1.92');
    expect(readdirSync(goodDir)).toEqual(['Ariadne-Setup-0.1.92.exe']);
    expect(existsSync(pendingDir)).toBe(false);
    expect(findGoodInstaller(goodDir, '0.1.92')).toBe(kept);
    expect(findGoodInstaller(goodDir, '0.1.89')).toBeUndefined();
  });

  it('keeps the older one when the download is another build', async () => {
    mkdirSync(goodDir);
    writeFileSync(join(goodDir, 'Ariadne-Setup-0.1.89.exe'), 'old');
    download('0.1.95');
    expect(
      await keepGoodInstaller({ pendingDir, goodDir, version: '0.1.92' }),
    ).toBeUndefined();
    expect(readdirSync(goodDir)).toEqual(['Ariadne-Setup-0.1.89.exe']);
    expect(existsSync(pendingDir)).toBe(false);
  });

  it('copies in the background, leaving the main process free', async () => {
    download('0.1.92');
    const keeping = keepGoodInstaller({
      pendingDir,
      goodDir,
      version: '0.1.92',
    });
    // Nothing was copied before the call returned: a copy in the call's
    // own turn holds every window and host answer back until it ends.
    expect(existsSync(join(goodDir, 'Ariadne-Setup-0.1.92.exe'))).toBe(false);
    expect(existsSync(pendingDir)).toBe(true);
    expect(await keeping).toBe(join(goodDir, 'Ariadne-Setup-0.1.92.exe'));
  });

  it('leaves a download the user started meanwhile', async () => {
    download('0.1.92');
    const kept = await keepGoodInstaller({
      pendingDir,
      goodDir,
      version: '0.1.92',
      downloadInUse: () => true,
    });
    expect(kept).toBe(join(goodDir, 'Ariadne-Setup-0.1.92.exe'));
    expect(existsSync(pendingDir)).toBe(true);
  });

  it('copes with no download at all', async () => {
    expect(
      await keepGoodInstaller({ pendingDir, goodDir, version: '0.1.92' }),
    ).toBeUndefined();
  });
});

describe('installerHash', () => {
  const yml = (path: string) =>
    [
      'version: 0.1.92',
      'files:',
      `  - url: ${path}`,
      '    sha512: inner==',
      '    size: 10',
      `path: ${path}`,
      'sha512: abc+/12==',
      "releaseDate: '2026-12-09T10:00:00.000Z'",
    ].join('\n');

  it('reads the top-level hash for that installer', () => {
    expect(
      installerHash(
        yml('Ariadne-Setup-0.1.92.exe'),
        'Ariadne-Setup-0.1.92.exe',
      ),
    ).toBe('abc+/12==');
  });

  it('refuses a file about another installer', () => {
    expect(
      installerHash(
        yml('Ariadne-Setup-0.1.93.exe'),
        'Ariadne-Setup-0.1.92.exe',
      ),
    ).toBeUndefined();
    expect(installerHash('path: x\nsha512: $$$', 'x')).toBeUndefined();
  });
});

describe('fetchGoodInstaller', () => {
  const version = '0.1.92';
  const exe = Buffer.from('the installer of build 92');
  const sha512 = createHash('sha512').update(exe).digest('base64');
  const api = 'https://api.github.com/repos/o/r';

  function server(options: { hash?: string; release?: boolean } = {}) {
    const yml = `version: ${version}\npath: Ariadne-Setup-${version}.exe\nsha512: ${options.hash ?? sha512}\n`;
    return vi.fn(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      // Releases are public: nothing sends a token.
      if (headers.authorization !== undefined) {
        return new Response(null, { status: 400 });
      }
      if (url === `${api}/releases/tags/build-92`) {
        if (options.release === false)
          return new Response(null, { status: 404 });
        return Response.json({
          assets: [
            { name: 'latest.yml', url: `${api}/releases/assets/1` },
            {
              name: `Ariadne-Setup-${version}.exe`,
              url: `${api}/releases/assets/2`,
            },
          ],
        });
      }
      if (url === `${api}/releases/assets/1`) return new Response(yml);
      if (url === `${api}/releases/assets/2`) return new Response(exe);
      return new Response(null, { status: 404 });
    });
  }

  const fetchWith = (fetch: ReturnType<typeof server>, v = version) =>
    fetchGoodInstaller({
      version: v,
      goodDir,
      owner: 'o',
      repo: 'r',
      fetch,
    });

  it('downloads the installer and checks it against latest.yml', async () => {
    const path = await fetchWith(server());
    expect(path).toBe(join(goodDir, `Ariadne-Setup-${version}.exe`));
    expect(readFileSync(path!)).toEqual(exe);
  });

  it('keeps nothing that does not match', async () => {
    await expect(fetchWith(server({ hash: 'AAAA' }))).rejects.toThrow(
      'does not match',
    );
    expect(readdirSync(goodDir)).toEqual([]);
  });

  it('gives up when the release is gone', async () => {
    expect(await fetchWith(server({ release: false }))).toBeUndefined();
  });

  it('does nothing for builds CI did not publish', async () => {
    const fetch = server();
    expect(await fetchWith(fetch, '0.0.0')).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
});
