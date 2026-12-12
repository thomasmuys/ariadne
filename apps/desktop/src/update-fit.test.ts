import { describe, expect, it, vi } from 'vitest';
import {
  downloadSize,
  driveOf,
  fitNote,
  measureUpdate,
  spaceMargin,
  type MeasureOptions,
} from './update-fit.ts';

const MB = 1024 * 1024;

/** What electron-builder writes to `latest.yml` for the NSIS installer. */
const latest = {
  version: '0.1.92',
  files: [
    {
      url: 'Ariadne-Setup-0.1.92.exe',
      sha512: 'abc',
      size: 88_604_160,
    },
  ],
};

describe('downloadSize', () => {
  it("reads the installer's size from latest.yml", () => {
    expect(downloadSize(latest)).toBe(88_604_160);
  });

  it('takes the .exe when the release lists more files', () => {
    expect(
      downloadSize({
        version: '0.1.92',
        files: [
          { url: 'Ariadne-0.1.92.blockmap', size: 90_000 },
          { url: 'Ariadne-Setup-0.1.92.EXE', size: 80 * MB },
        ],
      }),
    ).toBe(80 * MB);
  });

  it('knows nothing from a missing or unbelievable size', () => {
    expect(downloadSize({ version: '0.1.92' })).toBeUndefined();
    expect(
      downloadSize({ version: '0.1.92', files: [{ url: 'a.exe' }] }),
    ).toBeUndefined();
    for (const size of [0, -5, Number.NaN, Infinity, 1e15]) {
      expect(
        downloadSize({ version: '0.1.92', files: [{ url: 'a.exe', size }] }),
      ).toBeUndefined();
    }
  });
});

describe('driveOf', () => {
  it('names the drive a folder is on', () => {
    expect(driveOf('C:\\Users\\thomas\\AppData\\Local')).toBe('C:');
    expect(driveOf('d:/Apps/Ariadne')).toBe('D:');
    expect(driveOf('\\\\nas\\share\\apps\\Ariadne')).toBe('\\\\NAS\\SHARE');
    expect(driveOf('\\\\?\\C:\\Program Files\\Ariadne')).toBe('C:');
    expect(driveOf('/home/thomas')).toBe('/');
  });
});

describe('spaceMargin', () => {
  it('keeps at least 64 MB, or a tenth of a large need', () => {
    expect(spaceMargin(100 * MB)).toBe(64 * MB);
    expect(spaceMargin(1000 * MB)).toBe(100 * MB);
  });
});

function options(over: Partial<MeasureOptions> = {}): MeasureOptions {
  return {
    info: latest,
    downloaded: false,
    downloadDir:
      'C:\\Users\\thomas\\AppData\\Local\\@ariadnedesktop-updater\\pending',
    installDir: 'C:\\Users\\thomas\\AppData\\Local\\Programs\\@ariadnedesktop',
    runtimeDir: 'C:\\Users\\thomas\\AppData\\Local\\ariadne-host',
    installedBytes: async () => 300 * MB,
    freeSpace: async () => 10_000 * MB,
    ...over,
  };
}

describe('measureUpdate', () => {
  it('sizes the update and finds room on the shared drive', async () => {
    expect(await measureUpdate(options())).toEqual({
      size: 88_604_160,
      installSize: 300 * MB,
      space: 'ok',
      drive: 'C:',
    });
  });

  it('names the partial size but keeps room for the whole installer', async () => {
    const fit = await measureUpdate(
      options({
        partialBytes: async () => 4 * MB,
        freeSpace: async () => 180 * MB,
      }),
    );
    expect(fit).toMatchObject({
      size: 88_604_160,
      partialSize: 4 * MB,
      space: 'short',
      needed: 789_524_736,
    });
  });

  it('leaves the partial size out when it saves nothing or is unknown', async () => {
    const sizes = [88_604_160, undefined];
    for (const bytes of sizes) {
      const fit = await measureUpdate(
        options({ partialBytes: async () => bytes }),
      );
      expect(fit).not.toHaveProperty('partialSize');
    }
    const failed = await measureUpdate(
      options({ partialBytes: () => Promise.reject(new Error('offline')) }),
    );
    expect(failed).toMatchObject({ size: 88_604_160, space: 'ok' });
    const downloaded = await measureUpdate(
      options({ downloaded: true, partialBytes: async () => 4 * MB }),
    );
    expect(downloaded).not.toHaveProperty('partialSize');
  });

  it('refuses when the download, install and copy do not fit together', async () => {
    // 88,604,160 + 2 × 314,572,800 = 717,749,760 bytes, plus a tenth.
    const fit = await measureUpdate(
      options({ freeSpace: async () => 180 * MB }),
    );
    expect(fit).toMatchObject({
      space: 'short',
      drive: 'C:',
      needed: 789_524_736,
      free: 180 * MB,
    });
  });

  it('checks each drive for its own part', async () => {
    const free = vi.fn(async (dir: string) =>
      dir.startsWith('C:') ? 500 * MB : 330 * MB,
    );
    const fit = await measureUpdate(
      options({ installDir: 'D:\\Ariadne', freeSpace: free }),
    );
    // C: holds the download and the service's copy (448.5 MB with the
    // margin), D: the install (364 MB).
    expect(fit).toMatchObject({
      space: 'short',
      drive: 'D:',
      needed: 364 * MB,
      free: 330 * MB,
    });
    expect(free).toHaveBeenCalledTimes(2);
  });

  it('names no drive when both parts fit on different drives', async () => {
    const fit = await measureUpdate(options({ installDir: 'D:\\Ariadne' }));
    expect(fit.space).toBe('ok');
    expect(fit.drive).toBeUndefined();
  });

  it('only needs room for the install once the download is done', async () => {
    const fit = await measureUpdate(
      options({ downloaded: true, freeSpace: async () => 700 * MB }),
    );
    // 2 × 300 MB + 64 MB; the download is no longer named.
    expect(fit).toEqual({ installSize: 300 * MB, space: 'ok', drive: 'C:' });
  });

  it('checks no space when it knows neither size', async () => {
    const free = vi.fn(async () => 0);
    const fit = await measureUpdate(
      options({
        info: { version: '0.1.92' },
        installedBytes: async () => undefined,
        freeSpace: free,
      }),
    );
    expect(fit).toEqual({});
    expect(free).not.toHaveBeenCalled();
  });
});

describe('fitNote', () => {
  it('says only the changed parts download', () => {
    expect(
      fitNote({
        size: 151 * MB,
        partialSize: 4.1 * MB,
        installSize: 310 * MB,
        space: 'ok',
        drive: 'C:',
      }),
    ).toBe(
      '4.1 MB download (only what changed), about 310 MB installed. Enough free space on C:.',
    );
  });

  it('says how large the update is and that it fits', () => {
    expect(
      fitNote({
        size: 85 * MB,
        installSize: 310 * MB,
        space: 'ok',
        drive: 'C:',
      }),
    ).toBe('85 MB download, about 310 MB installed. Enough free space on C:.');
    expect(fitNote({ installSize: 310 * MB, space: 'ok' })).toBe(
      'About 310 MB installed. Enough free space.',
    );
  });

  it('says how much is needed and free when it does not fit', () => {
    expect(
      fitNote({
        size: 85 * MB,
        space: 'short',
        drive: 'C:',
        needed: 420 * MB,
        free: 180 * MB,
      }),
    ).toBe(
      '85 MB download. Not enough free space: needs 420 MB, 180 MB free on C:. Free up space, then check again.',
    );
  });

  it('says nothing when nothing is known', () => {
    expect(fitNote({})).toBe('');
  });
});
