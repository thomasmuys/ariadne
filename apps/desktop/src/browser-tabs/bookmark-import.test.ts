import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FoundBookmark } from './bookmark-files.ts';
import { BOOKMARK_FILE } from './bookmark-import-channels.ts';
import {
  BookmarkImporter,
  browserFolders,
  IMPORT_BATCH,
  MAX_BOOKMARK_FILE_BYTES,
} from './bookmark-import.ts';

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ariadne-bookmarks-'));
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

const chromeFile = (...urls: string[]) =>
  JSON.stringify({
    roots: {
      bookmark_bar: {
        type: 'folder',
        children: urls.map((url) => ({ type: 'url', name: url, url })),
      },
    },
  });

/** Writes a profile's `Bookmarks` (or another) file under the fake home. */
function profile(
  folder: string,
  dir: string,
  text: string,
  name = 'Bookmarks',
): void {
  mkdirSync(join(folder, dir), { recursive: true });
  writeFileSync(join(folder, dir, name), text);
}

function importer(chosen?: string) {
  const send = vi.fn((bookmarks: FoundBookmark[]) =>
    Promise.resolve({ added: bookmarks.length, existing: 0, overLimit: 0 }),
  );
  const made = new BookmarkImporter({
    browsers: browserFolders({
      platform: 'linux',
      home,
      localAppData: undefined,
    }),
    chooseFile: () => Promise.resolve(chosen),
    send,
  });
  return { importer: made, send };
}

describe('browserFolders', () => {
  it('knows where Chrome and Edge keep profiles on each system', () => {
    expect(
      browserFolders({
        platform: 'win32',
        home: 'C:\\Users\\t',
        localAppData: 'L',
      }).map(({ folder }) => folder.replaceAll('\\', '/')),
    ).toEqual(['L/Google/Chrome/User Data', 'L/Microsoft/Edge/User Data']);
    expect(
      browserFolders({
        platform: 'darwin',
        home: '/Users/t',
        localAppData: undefined,
      }).map(({ folder }) => folder),
    ).toEqual([
      '/Users/t/Library/Application Support/Google/Chrome',
      '/Users/t/Library/Application Support/Microsoft Edge',
    ]);
    expect(
      browserFolders({
        platform: 'win32',
        home: 'C:\\Users\\t',
        localAppData: undefined,
      }),
    ).toEqual([]);
    expect(
      browserFolders({
        platform: 'linux',
        home: '/home/t',
        localAppData: undefined,
        configHome: '/cfg',
      }).map(({ folder }) => folder),
    ).toEqual(['/cfg/google-chrome', '/cfg/microsoft-edge']);
  });
});

describe('BookmarkImporter', () => {
  it('lists the profiles with bookmarks, named as the browser names them', async () => {
    const chrome = join(home, '.config', 'google-chrome');
    profile(chrome, 'Profile 10', chromeFile());
    profile(chrome, 'Profile 2', chromeFile());
    profile(chrome, 'Default', chromeFile());
    profile(chrome, 'System Profile', chromeFile());
    mkdirSync(join(chrome, 'Profile 3'));
    writeFileSync(
      join(chrome, 'Local State'),
      JSON.stringify({
        profile: {
          info_cache: {
            Default: { name: 'Personal' },
            'Profile 2': { name: 'Work' },
          },
        },
      }),
    );
    profile(join(home, '.config', 'microsoft-edge'), 'Default', chromeFile());

    expect(await importer().importer.sources()).toEqual([
      { id: 'chrome:Default', label: 'Chrome: Personal' },
      { id: 'chrome:Profile 2', label: 'Chrome: Work' },
      { id: 'chrome:Profile 10', label: 'Chrome: Profile 10' },
      { id: 'edge:Default', label: 'Edge' },
    ]);
  });

  it('finds nothing where no browser is', async () => {
    expect(await importer().importer.sources()).toEqual([]);
  });

  it('imports a profile’s bookmarks, each address once', async () => {
    profile(
      join(home, '.config', 'microsoft-edge'),
      'Default',
      chromeFile(
        'https://a.example/',
        'https://b.example/',
        'https://a.example/',
      ),
    );
    const { importer: made, send } = importer();
    expect(await made.import('edge:Default')).toEqual({
      added: 2,
      existing: 0,
      overLimit: 0,
      found: 2,
    });
    expect(send.mock.calls[0]![0].map(({ url }) => url)).toEqual([
      'https://a.example/',
      'https://b.example/',
    ]);
  });

  it('reads the bookmarks Chrome keeps for a signed-in account too', async () => {
    const chrome = join(home, '.config', 'google-chrome');
    profile(chrome, 'Default', chromeFile('https://a.example/'));
    profile(
      chrome,
      'Default',
      chromeFile('https://a.example/', 'https://account.example/'),
      'AccountBookmarks',
    );
    profile(
      chrome,
      'Profile 1',
      chromeFile('https://only.example/'),
      'AccountBookmarks',
    );
    const { importer: made, send } = importer();
    expect((await made.sources()).map(({ id }) => id)).toEqual([
      'chrome:Default',
      'chrome:Profile 1',
    ]);
    expect(await made.import('chrome:Default')).toMatchObject({
      added: 2,
      found: 2,
    });
    expect(send.mock.calls[0]![0].map(({ url }) => url)).toEqual([
      'https://a.example/',
      'https://account.example/',
    ]);
  });

  it('sends a large import in parts and adds up what they did', async () => {
    const urls = Array.from(
      { length: IMPORT_BATCH * 2 + 1 },
      (_, i) => `https://site${i}.example/`,
    );
    profile(
      join(home, '.config', 'google-chrome'),
      'Default',
      chromeFile(...urls),
    );
    const { importer: made, send } = importer();
    expect(await made.import('chrome:Default')).toEqual({
      added: urls.length,
      existing: 0,
      overLimit: 0,
      found: urls.length,
    });
    expect(send.mock.calls.map(([part]) => part.length)).toEqual([
      IMPORT_BATCH,
      IMPORT_BATCH,
      1,
    ]);
  });

  it('reads only the sources it finds, never a path a window names', async () => {
    const { importer: made, send } = importer();
    await expect(made.import('chrome:Default')).rejects.toThrow(
      'no longer on this computer',
    );
    await expect(made.import(join(home, 'Bookmarks'))).rejects.toThrow(
      'no longer on this computer',
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('imports a bookmarks file the user picks, or nothing when they cancel', async () => {
    const file = join(home, 'bookmarks.html');
    writeFileSync(
      file,
      '<DL><p><DT><A HREF="https://a.example/">A</A><DT><A HREF="https://b.example/">B</A></DL>',
    );
    expect(await importer(file).importer.import(BOOKMARK_FILE)).toEqual({
      added: 2,
      existing: 0,
      overLimit: 0,
      found: 2,
    });
    expect(await importer(undefined).importer.import(BOOKMARK_FILE)).toBeNull();

    const notes = join(home, 'notes.txt');
    writeFileSync(notes, 'Just some notes.');
    await expect(
      importer(notes).importer.import(BOOKMARK_FILE),
    ).rejects.toThrow('isn’t a bookmarks file');
  });

  it('says when a file has no bookmarks, without calling the host', async () => {
    const file = join(home, 'empty.html');
    writeFileSync(file, '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p></DL>');
    const { importer: made, send } = importer(file);
    expect(await made.import(BOOKMARK_FILE)).toEqual({
      added: 0,
      existing: 0,
      overLimit: 0,
      found: 0,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a folder picked as a file', async () => {
    await expect(importer(home).importer.import(BOOKMARK_FILE)).rejects.toThrow(
      'isn’t a bookmarks file',
    );
  });

  it('refuses a file too large to be bookmarks', async () => {
    const file = join(home, 'huge.html');
    writeFileSync(file, '');
    truncateSync(file, MAX_BOOKMARK_FILE_BYTES + 1);
    await expect(importer(file).importer.import(BOOKMARK_FILE)).rejects.toThrow(
      'too large',
    );
  });
});
