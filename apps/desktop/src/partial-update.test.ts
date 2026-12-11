import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  downloadBytes,
  fetchBlockmap,
  keepInstalledBlockmap,
  parseBlockmap,
  partialDownloadBytes,
  PartialUpdates,
  releaseFileUrl,
  useInstalledBlockmap,
} from './partial-update.ts';

const FEED = { owner: 'thomasmuys', repo: 'ariadne' };

/** A blockmap as electron-builder writes it: gzipped JSON. */
function blockmap(blocks: [checksum: string, size: number][]) {
  return {
    version: '2' as const,
    files: [
      {
        name: 'file',
        offset: 0,
        checksums: blocks.map(([checksum]) => checksum),
        sizes: blocks.map(([, size]) => size),
      },
    ],
  };
}
const gz = (value: unknown) => gzipSync(JSON.stringify(value));

// Build 433 changed one block of 432; the rest is the same.
const map432 = blockmap([
  ['a', 100],
  ['b', 200],
  ['c', 300],
]);
const map433 = blockmap([
  ['a', 100],
  ['x', 250],
  ['c', 300],
]);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-partial-update-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A fetch that answers `url` with `body`, and 404 for anything else. */
function fetchOnly(url: string, body: Uint8Array) {
  return vi.fn((asked: string) =>
    Promise.resolve(
      asked === url
        ? new Response(new Uint8Array(body))
        : new Response(null, { status: 404 }),
    ),
  );
}
const url432 =
  'https://github.com/thomasmuys/ariadne/releases/download/build-432/Ariadne-Setup-0.1.432.exe.blockmap';

describe('releaseFileUrl', () => {
  it('names the file in the build’s release', () => {
    expect(releaseFileUrl(FEED, '0.1.432', 'latest.yml')).toBe(
      'https://github.com/thomasmuys/ariadne/releases/download/build-432/latest.yml',
    );
  });

  it('has none for a build CI did not publish', () => {
    expect(releaseFileUrl(FEED, '0.0.0-dev', 'latest.yml')).toBeUndefined();
  });
});

describe('parseBlockmap', () => {
  it('reads what electron-builder writes', () => {
    expect(parseBlockmap(gz(map432))).toEqual(map432);
  });

  it('refuses what is not a blockmap', () => {
    expect(parseBlockmap(Buffer.from('not gzip'))).toBeUndefined();
    expect(parseBlockmap(gz({ version: '2', files: [] }))).toBeUndefined();
    const uneven = blockmap([['a', 1]]);
    uneven.files[0]!.sizes.push(2);
    expect(parseBlockmap(gz(uneven))).toBeUndefined();
  });

  it('refuses one that unpacks too large', () => {
    // Over a hundred megabytes of JSON from a few hundred kilobytes.
    const bomb = gzipSync(Buffer.alloc(129 * 1024 * 1024, 32));
    expect(parseBlockmap(bomb)).toBeUndefined();
  });
});

describe('downloadBytes', () => {
  it('counts only the blocks the new build changed', () => {
    expect(downloadBytes(map432, map433)).toBe(250);
    expect(downloadBytes(map432, map432)).toBe(0);
  });
});

describe('fetchBlockmap', () => {
  it('downloads the blockmap published with the build', async () => {
    const fetch = fetchOnly(url432, gz(map432));
    const bytes = await fetchBlockmap({
      feed: FEED,
      version: '0.1.432',
      fetch,
    });
    expect(bytes && parseBlockmap(bytes)).toEqual(map432);
  });

  it('has none when the release has none or it is not one', async () => {
    expect(
      await fetchBlockmap({
        feed: FEED,
        version: '0.1.432',
        fetch: fetchOnly('elsewhere', gz(map432)),
      }),
    ).toBeUndefined();
    expect(
      await fetchBlockmap({
        feed: FEED,
        version: '0.1.432',
        fetch: fetchOnly(url432, Buffer.from('<html>')),
      }),
    ).toBeUndefined();
  });
});

describe('keepInstalledBlockmap', () => {
  it('keeps the running build’s blockmap and drops older ones', async () => {
    writeFileSync(join(dir, 'Ariadne-Setup-0.1.431.exe.blockmap'), 'old');
    writeFileSync(join(dir, 'installer.exe'), 'installer');
    writeFileSync(join(dir, 'current.blockmap'), 'cached');
    const fetch = fetchOnly(url432, gz(map432));
    const options = { updaterDir: dir, version: '0.1.432', feed: FEED, fetch };
    expect(await keepInstalledBlockmap(options)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual([
      'Ariadne-Setup-0.1.432.exe.blockmap',
      'current.blockmap',
      'installer.exe',
    ]);
    // Once kept, it is not fetched again.
    expect(await keepInstalledBlockmap(options)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps nothing when the release has no blockmap', async () => {
    const fetch = fetchOnly('elsewhere', gz(map432));
    expect(
      await keepInstalledBlockmap({
        updaterDir: dir,
        version: '0.1.432',
        feed: FEED,
        fetch,
      }),
    ).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('useInstalledBlockmap', () => {
  it('puts the kept blockmap where electron-updater reads it', () => {
    writeFileSync(join(dir, 'Ariadne-Setup-0.1.432.exe.blockmap'), gz(map432));
    // From a build that downloaded but was never installed.
    writeFileSync(join(dir, 'current.blockmap'), gz(map433));
    useInstalledBlockmap(dir, '0.1.432');
    expect(parseBlockmap(readFileSync(join(dir, 'current.blockmap')))).toEqual(
      map432,
    );
  });

  it('removes a blockmap that may describe another build', () => {
    writeFileSync(join(dir, 'current.blockmap'), gz(map433));
    useInstalledBlockmap(dir, '0.1.432');
    expect(existsSync(join(dir, 'current.blockmap'))).toBe(false);
  });
});

describe('partialDownloadBytes', () => {
  const kept = () =>
    writeFileSync(join(dir, 'Ariadne-Setup-0.1.432.exe.blockmap'), gz(map432));

  it('is what the download fetches from the cached installer', () => {
    kept();
    writeFileSync(join(dir, 'installer.exe'), Buffer.alloc(600));
    expect(
      partialDownloadBytes({
        updaterDir: dir,
        version: '0.1.432',
        next: gz(map433),
      }),
    ).toBe(250);
  });

  it('is unknown when the whole installer would download', () => {
    const ask = () =>
      partialDownloadBytes({
        updaterDir: dir,
        version: '0.1.432',
        next: gz(map433),
      });
    // Nothing cached.
    expect(ask()).toBeUndefined();
    // An installer the kept blockmap does not describe.
    kept();
    writeFileSync(join(dir, 'installer.exe'), Buffer.alloc(599));
    expect(ask()).toBeUndefined();
    // No installer.
    rmSync(join(dir, 'installer.exe'));
    expect(ask()).toBeUndefined();
    // A next blockmap that is not one.
    writeFileSync(join(dir, 'installer.exe'), Buffer.alloc(600));
    expect(
      partialDownloadBytes({
        updaterDir: dir,
        version: '0.1.432',
        next: Buffer.from('nope'),
      }),
    ).toBeUndefined();
  });
});

describe('PartialUpdates', () => {
  const url433 =
    'https://github.com/thomasmuys/ariadne/releases/download/build-433/Ariadne-Setup-0.1.433.exe.blockmap';

  function setup(fetch: ReturnType<typeof vi.fn>) {
    return new PartialUpdates({
      updaterDir: () => dir,
      version: '0.1.432',
      feed: FEED,
      fetch: fetch as never,
    });
  }

  it('keeps this build’s blockmap and sizes the next build from it', async () => {
    const fetch = vi.fn((url: string) =>
      Promise.resolve(
        new Response(new Uint8Array(url === url432 ? gz(map432) : gz(map433))),
      ),
    );
    const partial = setup(fetch);
    await partial.keep();
    writeFileSync(join(dir, 'installer.exe'), Buffer.alloc(600));
    expect(await partial.bytesFor('0.1.433')).toBe(250);
    // Asked again at the next check: the blockmap is not fetched again.
    expect(await partial.bytesFor('0.1.433')).toBe(250);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([url432, url433]);
    await partial.prepare();
    expect(parseBlockmap(readFileSync(join(dir, 'current.blockmap')))).toEqual(
      map432,
    );
  });

  it('tries a failed fetch again at the next check', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetch = vi.fn(() => Promise.reject(new Error('offline')));
    const partial = setup(fetch);
    await expect(partial.bytesFor('0.1.433')).rejects.toThrow('offline');
    await expect(partial.bytesFor('0.1.433')).rejects.toThrow('offline');
    // This build's blockmap and the next one's, each time.
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('asks again for a blockmap the release did not have yet', async () => {
    let published = false;
    const fetch = vi.fn((url: string) =>
      Promise.resolve(
        url === url432
          ? new Response(new Uint8Array(gz(map432)))
          : published
            ? new Response(new Uint8Array(gz(map433)))
            : new Response(null, { status: 404 }),
      ),
    );
    const partial = setup(fetch);
    writeFileSync(join(dir, 'installer.exe'), Buffer.alloc(600));
    expect(await partial.bytesFor('0.1.433')).toBeUndefined();
    published = true;
    expect(await partial.bytesFor('0.1.433')).toBe(250);
  });

  it('keeps this build’s blockmap before sizing or downloading', async () => {
    let answer: (response: Response) => void = () => {};
    const fetch = vi.fn(
      () => new Promise<Response>((resolve) => (answer = resolve)),
    );
    const partial = setup(fetch);
    // The first launch of a build: the check runs while it is kept.
    void partial.keep();
    const prepared = partial.prepare();
    answer(new Response(new Uint8Array(gz(map432))));
    await prepared;
    expect(fetch).toHaveBeenCalledOnce();
    expect(parseBlockmap(readFileSync(join(dir, 'current.blockmap')))).toEqual(
      map432,
    );
  });

  it('downloads the whole installer when this build has no blockmap', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Left by a build that downloaded but never installed.
    writeFileSync(join(dir, 'current.blockmap'), gz(map433));
    const partial = setup(vi.fn(() => Promise.reject(new Error('offline'))));
    await partial.prepare();
    // electron-updater then asks the new release for it, finds none and
    // downloads the whole installer.
    expect(existsSync(join(dir, 'current.blockmap'))).toBe(false);
  });

  it('only warns when the blockmap cannot be kept', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      await setup(vi.fn(() => Promise.reject(new Error('offline')))).keep(),
    ).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('does nothing before electron-updater’s folder is known', async () => {
    const fetch = vi.fn();
    const partial = new PartialUpdates({
      updaterDir: () => undefined,
      version: '0.1.432',
      feed: FEED,
      fetch: fetch as never,
    });
    expect(await partial.keep()).toBe(false);
    expect(await partial.bytesFor('0.1.433')).toBeUndefined();
    await partial.prepare();
    expect(fetch).not.toHaveBeenCalled();
  });
});
