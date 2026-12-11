import type { BookmarkImport } from '@ariadne/contracts';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  BOOKMARK_FILE,
  type BookmarkImportResult,
  type BookmarkSource,
} from './bookmark-import-channels.ts';
import {
  bookmarksToSend,
  chromeBookmarks,
  htmlBookmarks,
  type FoundBookmark,
} from './bookmark-files.ts';

/** Largest bookmarks file read; HTML exports carry each site's icon. */
export const MAX_BOOKMARK_FILE_BYTES = 32 * 1024 * 1024;
/** Largest `Local State` file read, for profile names. */
const MAX_LOCAL_STATE_BYTES = 8 * 1024 * 1024;
/** Most entries of a browser's data folder looked at. */
const MAX_FOLDER_ENTRIES = 500;
/** The folders Chrome and Edge keep a profile in. */
const PROFILE_FOLDER = /^(Default|Profile \d{1,4})$/;

/** Where a browser keeps its profiles on this computer. */
export interface BrowserFolder {
  /** `chrome` or `edge`, the start of each source's id. */
  browser: string;
  /** The browser's name as the user knows it. */
  name: string;
  folder: string;
}

/** Chrome's and Edge's data folders on this kind of computer. */
export function browserFolders({
  platform,
  home,
  localAppData,
}: {
  platform: NodeJS.Platform;
  home: string;
  /** `%LOCALAPPDATA%` on Windows. */
  localAppData: string | undefined;
}): BrowserFolder[] {
  const folders = (chrome: string[], edge: string[]): BrowserFolder[] => [
    { browser: 'chrome', name: 'Chrome', folder: join(...chrome) },
    { browser: 'edge', name: 'Edge', folder: join(...edge) },
  ];
  if (platform === 'win32') {
    if (!localAppData) return [];
    return folders(
      [localAppData, 'Google', 'Chrome', 'User Data'],
      [localAppData, 'Microsoft', 'Edge', 'User Data'],
    );
  }
  if (platform === 'darwin') {
    const support = join(home, 'Library', 'Application Support');
    return folders([support, 'Google', 'Chrome'], [support, 'Microsoft Edge']);
  }
  return folders(
    [home, '.config', 'google-chrome'],
    [home, '.config', 'microsoft-edge'],
  );
}

/** A file's text, refused when it is larger than `max` bytes. */
async function readCapped(path: string, max: number): Promise<string> {
  const { size } = await stat(path);
  if (size > max) {
    throw new Error(
      `That file is too large for a bookmarks file (more than ${Math.round(max / 1024 / 1024)} MB).`,
    );
  }
  return readFile(path, 'utf8');
}

/** The names the user gave the browser's profiles, by folder. */
async function profileNames(folder: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  try {
    const state: unknown = JSON.parse(
      await readCapped(join(folder, 'Local State'), MAX_LOCAL_STATE_BYTES),
    );
    const cache = (state as { profile?: { info_cache?: unknown } } | null)
      ?.profile?.info_cache;
    if (typeof cache !== 'object' || cache === null) return names;
    for (const [dir, info] of Object.entries(cache)) {
      const name = (info as { name?: unknown } | null)?.name;
      if (typeof name === 'string' && name.trim()) {
        names.set(dir, name.trim().slice(0, 100));
      }
    }
  } catch {
    // No names to show: the profile's folder name stands in.
  }
  return names;
}

/** `Default` first, then `Profile 1`, `Profile 2`, … in number order. */
const profileOrder = (a: string, b: string) =>
  a === 'Default'
    ? -1
    : b === 'Default'
      ? 1
      : a.localeCompare(b, 'en', { numeric: true });

interface FoundSource extends BookmarkSource {
  file: string;
}

/** The profiles of one browser that have a bookmarks file. */
async function sourcesIn(browser: BrowserFolder): Promise<FoundSource[]> {
  let entries: string[];
  try {
    entries = await readdir(browser.folder);
  } catch {
    return []; // Not installed, or never started.
  }
  const dirs = entries
    .slice(0, MAX_FOLDER_ENTRIES)
    .filter((dir) => PROFILE_FOLDER.test(dir))
    .sort(profileOrder);
  const withBookmarks: string[] = [];
  for (const dir of dirs) {
    const isFile = await stat(join(browser.folder, dir, 'Bookmarks')).then(
      (file) => file.isFile(),
      () => false,
    );
    if (isFile) withBookmarks.push(dir);
  }
  const names =
    withBookmarks.length > 1
      ? await profileNames(browser.folder)
      : new Map<string, string>();
  return withBookmarks.map((dir) => ({
    id: `${browser.browser}:${dir}`,
    label:
      withBookmarks.length > 1
        ? `${browser.name}: ${names.get(dir) ?? dir}`
        : browser.name,
    file: join(browser.folder, dir, 'Bookmarks'),
  }));
}

/** Every Chrome and Edge profile on this computer with bookmarks. */
async function findSources(
  browsers: readonly BrowserFolder[],
): Promise<FoundSource[]> {
  const found = await Promise.all(browsers.map(sourcesIn));
  return found.flat();
}

/** The bookmarks in a file the user picked: a bookmarks HTML file, or a Chrome or Edge `Bookmarks` file. */
function fileBookmarks(path: string, text: string): FoundBookmark[] {
  const json =
    basename(path) === 'Bookmarks' || text.trimStart().startsWith('{');
  if (json) return chromeBookmarks(text);
  const found = htmlBookmarks(text);
  if (found.length === 0 && !/<dl/i.test(text.slice(0, 64 * 1024))) {
    throw new Error('That file isn’t a bookmarks file.');
  }
  return found;
}

/** What the bookmark import needs from the rest of main. */
export interface BookmarkImporterOptions {
  browsers: readonly BrowserFolder[];
  /** Asks the user for a bookmarks file; undefined when they cancel. */
  chooseFile: () => Promise<string | undefined>;
  /** Sends bookmarks to the host (`bookmarks.import`). */
  send: (bookmarks: FoundBookmark[]) => Promise<BookmarkImport>;
}

/**
 * Bookmark import from Chrome and Edge on this computer, or from a
 * bookmarks file: finds them, reads them and hands them to the host,
 * which keeps out what is bookmarked already.
 */
export class BookmarkImporter {
  readonly #options: BookmarkImporterOptions;

  constructor(options: BookmarkImporterOptions) {
    this.#options = options;
  }

  /** The profiles windows can offer. */
  async sources(): Promise<BookmarkSource[]> {
    const found = await findSources(this.#options.browsers);
    return found.map(({ id, label }) => ({ id, label }));
  }

  /**
   * Imports from a source's id or `BOOKMARK_FILE`; null when the user
   * picked no file. Only sources found again now can be read, so a window
   * never names a file itself.
   */
  async import(source: string): Promise<BookmarkImportResult | null> {
    const all = await this.#read(source);
    if (!all) return null;
    const { bookmarks, left } = bookmarksToSend(all);
    const done =
      bookmarks.length > 0
        ? await this.#options.send(bookmarks)
        : { added: 0, existing: 0, overLimit: 0 };
    return {
      ...done,
      overLimit: done.overLimit + left,
      found: bookmarks.length + left,
    };
  }

  async #read(source: string): Promise<FoundBookmark[] | undefined> {
    if (source === BOOKMARK_FILE) {
      const path = await this.#options.chooseFile();
      if (!path) return undefined;
      return fileBookmarks(
        path,
        await readCapped(path, MAX_BOOKMARK_FILE_BYTES),
      );
    }
    const sources = await findSources(this.#options.browsers);
    const found = sources.find(({ id }) => id === source);
    if (!found) {
      throw new Error('Those bookmarks are no longer on this computer.');
    }
    return chromeBookmarks(
      await readCapped(found.file, MAX_BOOKMARK_FILE_BYTES),
    );
  }
}
