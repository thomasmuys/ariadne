import { adsAndTrackingLists, FiltersEngine } from '@ghostery/adblocker';

/**
 * The filter lists ad blocking uses: Ghostery's default set for ads and
 * trackers (EasyList, EasyPrivacy, Peter Lowe's and uBlock Origin's), with
 * uBlock Origin's resources (stand-ins for blocked scripts). They are
 * downloaded, parsed into an engine apart from main (`ad-block-worker.ts`)
 * and kept in a file, so a start reads the file and is ready at once. The
 * lists come from the network, so their size and lines are capped.
 */

/** The lists' address prefix in Ghostery's repository, as the library has it. */
const LIST_PREFIX =
  'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets';
export const LIST_URLS: readonly string[] = adsAndTrackingLists;
export const RESOURCES_URL = `${LIST_PREFIX}/ublock-origin/resources.json`;

/** Longest list read, in characters (EasyList is about 2 million). */
export const MAX_LIST_CHARS = 8 * 1024 * 1024;
/** Longest the lists may be together. */
export const MAX_LISTS_CHARS = 32 * 1024 * 1024;
/** Longest line kept from a list: real filters are far shorter. */
export const MAX_FILTER_LENGTH = 4096;
/** Longest engine file read, in bytes (about 7 MB for the default lists). */
export const MAX_ENGINE_BYTES = 48 * 1024 * 1024;
/** How long one list may take to download. */
const DOWNLOAD_TIMEOUT_MS = 60_000;

/** The lists' text, as downloaded. */
export interface ListTexts {
  lists: string[];
  resources: string;
}

/**
 * The text at `url`, read as it arrives and given up once it is longer
 * than `maxChars`, so a huge or endless answer never fills memory.
 */
export async function fetchCapped(
  fetchUrl: (url: string, init: { signal: AbortSignal }) => Promise<Response>,
  url: string,
  maxChars: number,
  stop?: AbortSignal,
): Promise<string> {
  const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const response = await fetchUrl(url, {
    signal: stop ? AbortSignal.any([timeout, stop]) : timeout,
  });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > maxChars) {
      await reader.cancel();
      throw new Error(`${url} is longer than a filter list can be`);
    }
  }
  return text + decoder.decode();
}

/**
 * Every list and the resources, or a failure for the first that could not
 * be read, which stops the other downloads.
 */
export async function downloadLists(
  fetchUrl: (url: string, init: { signal: AbortSignal }) => Promise<Response>,
): Promise<ListTexts> {
  const stop = new AbortController();
  const read = (url: string) =>
    fetchCapped(fetchUrl, url, MAX_LIST_CHARS, stop.signal).catch(
      (error: unknown) => {
        stop.abort();
        throw error;
      },
    );
  const [resources, ...lists] = await Promise.all([
    read(RESOURCES_URL),
    ...LIST_URLS.map(read),
  ]);
  const total = lists.reduce((sum, list) => sum + list.length, 0);
  if (total > MAX_LISTS_CHARS) {
    throw new Error('The filter lists are longer than they can be');
  }
  return { lists, resources };
}

/** The lists' lines, without any longer than a filter can be. */
function filterLines(lists: readonly string[]): string {
  const kept: string[] = [];
  for (const list of lists) {
    for (const line of list.split('\n')) {
      if (line.length <= MAX_FILTER_LENGTH) kept.push(line);
    }
  }
  return kept.join('\n');
}

/**
 * Parses the lists into an engine and returns it as bytes, to keep in a
 * file and send back to main. Takes about half a second for the default
 * lists, hence the worker.
 */
export function buildEngine({ lists, resources }: ListTexts): Uint8Array {
  // Network and page rules only: the app sets no content security policies.
  const engine = FiltersEngine.parse(filterLines(lists), {
    loadCSPFilters: false,
  });
  if (resources) engine.updateResources(resources, String(resources.length));
  return engine.serialize();
}

/** The engine kept in `bytes`, or undefined when they are not one this version reads. */
export function readEngine(bytes: Uint8Array): FiltersEngine | undefined {
  try {
    return FiltersEngine.deserialize(bytes);
  } catch {
    // Written by another version of the library, or damaged: download again.
    return undefined;
  }
}
