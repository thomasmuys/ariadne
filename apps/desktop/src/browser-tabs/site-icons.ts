import type { Session } from 'electron';
import {
  MAX_SITE_ICON_BYTES,
  MAX_SITE_URL,
  type SiteIcon,
  type SiteIconType,
} from '@ariadne/contracts';
import { webUrl } from './address.ts';

/** How long a site's icon is kept before a visit fetches it again. */
export const ICON_REFRESH_MS = 24 * 60 * 60 * 1000;
/** How long fetching one icon may take. */
export const ICON_FETCH_TIMEOUT_MS = 10_000;
/** Most sites whose fetch time is remembered; the oldest are forgotten. */
const MAX_REMEMBERED = 1000;

/** A fetched icon: its bytes, cut at `MAX_SITE_ICON_BYTES + 1`, and its type header. */
export interface FetchedIcon {
  bytes: Uint8Array;
  contentType: string;
}

/** Fetches an icon's address in the tab's session, without its cookies. */
export type FetchIcon = (url: string) => Promise<FetchedIcon | undefined>;

export interface SiteIconOptions {
  /** Keeps the icon for the page's site (the host's `browserHistory.recordIcon`). */
  record(url: string, icon: SiteIcon): void;
  now?(): number;
}

/**
 * Keeps the icon (favicon) of each site the user's own tabs show, for a new
 * tab's tiles: the first icon a page names that is a picture of a kept
 * type and size, once a day per site at most.
 */
export class SiteIcons {
  readonly #options: SiteIconOptions;
  /** When each site's icon was last fetched, oldest first. */
  readonly #fetched = new Map<string, number>();

  constructor(options: SiteIconOptions) {
    this.#options = options;
  }

  /**
   * A page at `pageUrl` named its icons, to fetch with `fetch`; resolves
   * once done (for tests).
   */
  async seen(
    pageUrl: string,
    icons: readonly string[],
    fetch: FetchIcon,
  ): Promise<void> {
    const page = webUrl(pageUrl);
    if (!page || page.length > MAX_SITE_URL) return;
    const site = new URL(page).origin;
    const now = (this.#options.now ?? Date.now)();
    const last = this.#fetched.get(site);
    if (last !== undefined && now - last < ICON_REFRESH_MS) return;
    const source = icons.find(isIconAddress);
    if (!source) return;
    this.#remember(site, now);
    try {
      const icon = await read(source, fetch);
      if (icon) this.#options.record(page, icon);
    } catch {
      // A missing icon only leaves the tile with its letter.
      this.#fetched.delete(site);
    }
  }

  #remember(site: string, now: number): void {
    this.#fetched.delete(site);
    this.#fetched.set(site, now);
    if (this.#fetched.size > MAX_REMEMBERED) {
      const oldest = this.#fetched.keys().next().value;
      if (oldest !== undefined) this.#fetched.delete(oldest);
    }
  }
}

async function read(
  source: string,
  fetch: FetchIcon,
): Promise<SiteIcon | undefined> {
  if (source.startsWith('data:')) return dataIcon(source);
  const fetched = await fetch(source);
  return fetched && iconOf(fetched.bytes, fetched.contentType);
}

/** Fetches an icon in a tab's session, without its cookies or sign-ins. */
export async function fetchIcon(
  session: Session,
  url: string,
): Promise<FetchedIcon | undefined> {
  const response = await session.fetch(url, {
    signal: AbortSignal.timeout(ICON_FETCH_TIMEOUT_MS),
    credentials: 'omit',
  });
  const bytes = await readCapped(response);
  if (!bytes) return undefined;
  return { bytes, contentType: response.headers.get('content-type') ?? '' };
}

/** Longest `data:` icon address read: a kept icon in base64, and its header. */
const MAX_DATA_URL = Math.ceil(MAX_SITE_ICON_BYTES / 3) * 4 + 100;

const isIconAddress = (url: string) =>
  url.startsWith('data:image/')
    ? url.length <= MAX_DATA_URL
    : webUrl(url) !== undefined;

/** The icon in a `data:` address, base64 or not. */
export function dataIcon(url: string): SiteIcon | undefined {
  const comma = url.indexOf(',');
  if (comma === -1 || url.length > MAX_DATA_URL) return undefined;
  const header = url.slice(5, comma).toLowerCase();
  const body = url.slice(comma + 1);
  const [type = ''] = header.split(';');
  let bytes: Uint8Array;
  try {
    bytes = header.endsWith(';base64')
      ? Buffer.from(body, 'base64')
      : Buffer.from(decodeURIComponent(body), 'utf8');
  } catch {
    return undefined;
  }
  return iconOf(bytes, type);
}

/**
 * The bytes as a kept icon: their type read from the bytes themselves (an
 * SVG also by its header), or undefined when they are not a picture of a
 * kept type or are too large.
 */
export function iconOf(
  bytes: Uint8Array,
  contentType: string,
): SiteIcon | undefined {
  if (bytes.length === 0 || bytes.length > MAX_SITE_ICON_BYTES) {
    return undefined;
  }
  const type = sniff(bytes, contentType);
  return type && { type, data: Buffer.from(bytes).toString('base64') };
}

const startsWith = (bytes: Uint8Array, start: readonly number[], at = 0) =>
  start.every((byte, i) => bytes[at + i] === byte);
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

function sniff(
  bytes: Uint8Array,
  contentType: string,
): SiteIconType | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (startsWith(bytes, [0, 0, 1, 0])) return 'image/x-icon';
  if (startsWith(bytes, ascii('GIF8'))) return 'image/gif';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) {
    return 'image/webp';
  }
  const declared = contentType.split(';')[0]?.trim().toLowerCase();
  if (declared !== 'image/svg+xml') return undefined;
  // An SVG is text; a picture drawn in an <img> runs no script.
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('utf8');
  return head.includes('<svg') ? 'image/svg+xml' : undefined;
}

/**
 * Reads a response's body up to `max + 1` bytes, so a larger one is
 * known to be too large without reading it all.
 */
export async function readCapped(
  response: Response,
  max = MAX_SITE_ICON_BYTES,
): Promise<Uint8Array | undefined> {
  if (!response.body) return undefined;
  if (!response.ok) {
    await response.body.cancel().catch(() => undefined);
    return undefined;
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (length <= max) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      length += value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(parts).subarray(0, max + 1);
}
