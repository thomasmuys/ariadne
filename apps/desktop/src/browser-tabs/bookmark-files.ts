import {
  ImportedBookmark,
  MAX_BOOKMARKS,
  MAX_SITE_URL,
} from '@ariadne/contracts';

/**
 * Reading bookmarks out of other browsers' files: Chrome's and Edge's
 * `Bookmarks` (JSON) and the bookmarks HTML file every browser exports.
 * The files are untrusted: sizes, depth and counts are capped, every loop
 * moves forward, and only web addresses are kept. Folders are flattened.
 */

/** A bookmark as read, ready for `bookmarks.import`. */
export type FoundBookmark = ImportedBookmark;

/** Deepest folder nesting read; Chrome itself shows far fewer levels. */
export const MAX_FOLDER_DEPTH = 64;
/** Most entries (bookmarks and folders) read from one file. */
export const MAX_FILE_ENTRIES = 100_000;
/** Longest title kept, in characters, before contracts cut it further. */
const MAX_TITLE_CHARS = 2000;

/** Microseconds from 1601-01-01 (Chrome's clock) to 1970-01-01. */
const CHROME_EPOCH_OFFSET_MS = 11_644_473_600_000;

/** An ISO time from milliseconds since 1970, or nothing for a time that makes no sense. */
function isoTime(ms: number): string | undefined {
  // Before 1995 no browser had bookmarks; a time that far back is a misread.
  if (!Number.isFinite(ms) || ms < Date.UTC(1995, 0, 1)) return undefined;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** One found bookmark, or nothing when the address is not a web address. */
function found(
  url: unknown,
  title: unknown,
  addedAt: string | undefined,
): FoundBookmark | undefined {
  if (typeof url !== 'string' || url.length > MAX_SITE_URL) return undefined;
  let href: string;
  try {
    // As the browser writes it, so `HTTPS://Example.com` matches a bookmark
    // of `https://example.com/`, and control characters become `%01`.
    href = new URL(url).href;
  } catch {
    return undefined;
  }
  const text = typeof title === 'string' ? title : '';
  const bookmark = ImportedBookmark.safeParse({
    url: href,
    title: text.slice(0, MAX_TITLE_CHARS).replace(/\s+/g, ' ').trim(),
    ...(addedAt ? { addedAt } : {}),
  });
  return bookmark.success ? bookmark.data : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Chrome's `date_added`: microseconds since 1601, as a string of digits. */
function chromeTime(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) return undefined;
  return isoTime(Number(value) / 1000 - CHROME_EPOCH_OFFSET_MS);
}

const NOT_CHROME = 'That file isn’t a Chrome or Edge bookmarks file.';

/** The top folders of a `Bookmarks` file: bookmarks bar, other, mobile. */
function chromeRoots(text: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(NOT_CHROME);
  }
  const roots = isRecord(data) ? data.roots : undefined;
  if (!isRecord(roots)) throw new Error(NOT_CHROME);
  return roots;
}

/**
 * The bookmarks in a Chrome or Edge `Bookmarks` file, bookmarks bar first,
 * each folder's in its order. Throws when the text is not such a file.
 */
export function chromeBookmarks(text: string): FoundBookmark[] {
  const roots = chromeRoots(text);
  const result: FoundBookmark[] = [];
  // Depth first without recursion: the file decides how deep folders go.
  const stack: { node: unknown; depth: number }[] = Object.values(roots)
    .reverse()
    .map((node) => ({ node, depth: 0 }));
  let read = 0;
  while (stack.length > 0 && read < MAX_FILE_ENTRIES) {
    const { node, depth } = stack.pop()!;
    read++;
    if (!isRecord(node)) continue;
    if (node.type === 'url') {
      const bookmark = found(node.url, node.name, chromeTime(node.date_added));
      if (bookmark) result.push(bookmark);
    } else if (Array.isArray(node.children) && depth < MAX_FOLDER_DEPTH) {
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push({ node: node.children[i], depth: depth + 1 });
      }
    }
  }
  return result;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Text with the character references a bookmarks file uses replaced. */
function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/gi,
    (whole, name: string) => {
      if (name.startsWith('#')) {
        const code =
          name[1] === 'x' || name[1] === 'X'
            ? parseInt(name.slice(2), 16)
            : parseInt(name.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    },
  );
}

/** The value of `name="…"` in one tag, if it has one. */
function attribute(tag: string, name: string): string | undefined {
  // Linear: no nested repeats, and the tag ends at its first `>`.
  const match = new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  return match?.[1] === undefined ? undefined : decodeEntities(match[1]);
}

/**
 * The links in a bookmarks HTML file (the Netscape format Chrome, Edge,
 * Firefox and Safari export), in file order. `ADD_DATE` is seconds since 1970.
 */
export function htmlBookmarks(text: string): FoundBookmark[] {
  // ASCII only: `toLowerCase` makes some letters longer (`İ` becomes two),
  // and positions found in `lower` must hold in `text`.
  const lower = text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const result: FoundBookmark[] = [];
  let at = 0;
  /** Once no `</a` is left, looking for one again would cost each link a scan of the rest. */
  let closesLeft = true;
  for (let read = 0; read < MAX_FILE_ENTRIES; read++) {
    const start = lower.indexOf('<a', at);
    if (start < 0) break;
    // Past `<a` whatever comes next, so every pass moves forward.
    at = start + 2;
    if (!/\s/.test(lower[start + 2] ?? '')) continue;
    const tagEnd = lower.indexOf('>', at);
    if (tagEnd < 0) break;
    const close: number = closesLeft ? lower.indexOf('</a', tagEnd) : -1;
    closesLeft = close >= 0;
    const tag = text.slice(start, tagEnd);
    const seconds = Number(attribute(tag, 'add_date'));
    // Without a closing tag, the title ends at the next tag.
    const next = close < 0 ? lower.indexOf('<', tagEnd) : close;
    const titleEnd = Math.min(
      next < 0 ? text.length : next,
      tagEnd + 1 + MAX_TITLE_CHARS,
    );
    const bookmark = found(
      attribute(tag, 'href'),
      decodeEntities(text.slice(tagEnd + 1, titleEnd)),
      seconds > 0 ? isoTime(seconds * 1000) : undefined,
    );
    if (bookmark) result.push(bookmark);
    at = close < 0 ? tagEnd + 1 : close;
  }
  return result;
}

/**
 * Each address once, in the order first seen, and at most `MAX_BOOKMARKS`
 * of them: what one import sends. `left` counts those past the cap.
 */
export function bookmarksToSend(all: readonly FoundBookmark[]): {
  bookmarks: FoundBookmark[];
  left: number;
} {
  const seen = new Set<string>();
  const unique = all.filter(({ url }) => {
    if (seen.has(url)) return false;
    seen.add(url);
    return true;
  });
  return {
    bookmarks: unique.slice(0, MAX_BOOKMARKS),
    left: Math.max(0, unique.length - MAX_BOOKMARKS),
  };
}
