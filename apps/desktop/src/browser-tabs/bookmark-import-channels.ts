import type { BookmarkImport } from '@ariadne/contracts';
import type { RendererIpc } from '../bridge-ipc.ts';

/** A browser profile on this computer whose bookmarks can be imported. */
export interface BookmarkSource {
  /** Which browser and profile, as main knows it; opaque to windows. */
  id: string;
  /** What the user sees: `Chrome`, or `Edge: Work` when there are several. */
  label: string;
}

/** Import from a bookmarks HTML file the user picks. */
export const BOOKMARK_FILE = 'file';

/**
 * What an import did, with how many different addresses were found;
 * `overLimit` also counts those one import could not send.
 */
export interface BookmarkImportResult extends BookmarkImport {
  found: number;
}

/** A window asks for the `BookmarkSource`s on this computer. */
export const BOOKMARK_SOURCES_CHANNEL = 'ariadne:bookmark-sources';
/**
 * A window asks to import from a source's id or `BOOKMARK_FILE`; main
 * answers a `BookmarkImportResult`, or null when no file was picked.
 */
export const IMPORT_BOOKMARKS_CHANNEL = 'ariadne:import-bookmarks';

/** Settings › Browser's bookmark import. */
export interface BookmarkImportApi {
  bookmarkSources(): Promise<BookmarkSource[]>;
  importBookmarks(source: string): Promise<BookmarkImportResult | null>;
}

export function bookmarkImportApi(ipc: RendererIpc): BookmarkImportApi {
  return {
    bookmarkSources: () =>
      ipc.invoke(BOOKMARK_SOURCES_CHANNEL) as Promise<BookmarkSource[]>,
    importBookmarks: (source) =>
      ipc.invoke(
        IMPORT_BOOKMARKS_CHANNEL,
        source,
      ) as Promise<BookmarkImportResult | null>,
  };
}
