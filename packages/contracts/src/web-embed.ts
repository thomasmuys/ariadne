/*
 * A web embed: a live web page shown inside a page, at a height the user
 * picks. In Markdown it is a link to `ariadne:web?…` alone in its paragraph,
 * the page's address and the height in the query, so agents see what it
 * shows and can add one by writing that line.
 */

/** The editor node, and the Yjs element a page stores it as. */
export const WEB_EMBED_NODE = 'webEmbed';

/** What a web embed's Markdown link points to, before its query. */
export const WEB_EMBED_LINK = 'ariadne:web';

/**
 * The Electron partition every web embed runs in: a session of its own,
 * apart from the app's windows and the user's browser profiles, so an
 * embedded page never sees a sign-in made elsewhere. Persistent, so a
 * cookie banner dismissed once stays dismissed.
 */
export const WEB_EMBED_PARTITION = 'persist:web-embeds';

/** Longest address a web embed or link card keeps. */
export const MAX_WEB_URL_CHARS = 2048;

/** Heights a web embed may have, in pixels. */
export const MIN_WEB_EMBED_HEIGHT = 160;
export const MAX_WEB_EMBED_HEIGHT = 1600;

/** The heights the embed's size menu offers, smallest first. */
export const WEB_EMBED_SIZES = [
  { label: 'Small', height: 320 },
  { label: 'Medium', height: 480 },
  { label: 'Large', height: 720 },
  { label: 'Tall', height: 960 },
] as const;

/** The height a new embed starts at. */
export const DEFAULT_WEB_EMBED_HEIGHT = 480;

/** The address, normalised, if it is an http(s) link of a sane length. */
export function webUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_WEB_URL_CHARS) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** A height from any value, whole and within the limits; the default for junk. */
export function webEmbedHeight(value: unknown): number {
  const asked = typeof value === 'string' ? Number(value) : value;
  if (typeof asked !== 'number' || !Number.isFinite(asked)) {
    return DEFAULT_WEB_EMBED_HEIGHT;
  }
  return Math.round(
    Math.min(Math.max(asked, MIN_WEB_EMBED_HEIGHT), MAX_WEB_EMBED_HEIGHT),
  );
}

/** What a web embed shows, as a page stores it. */
export interface WebEmbed {
  url: string;
  height: number;
}

/**
 * The embed's Markdown link target: `ariadne:web?height=480&url=…`. The
 * address is fully escaped, parentheses included, so it can't end the link.
 */
export function webEmbedHref(embed: WebEmbed): string {
  const url = encodeURIComponent(embed.url).replace(
    /[()]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${WEB_EMBED_LINK}?height=${webEmbedHeight(embed.height)}&url=${url}`;
}

/**
 * The embed a link target stands for, or undefined unless it is
 * `ariadne:web?…` with a web address, at most a height besides, and each
 * once. Anything else stays a plain link, as written.
 */
export function webEmbedFromHref(href: string): WebEmbed | undefined {
  if (!href.startsWith(`${WEB_EMBED_LINK}?`)) return undefined;
  if (href.length > MAX_WEB_URL_CHARS * 4) return undefined;
  const params = new URLSearchParams(href.slice(WEB_EMBED_LINK.length + 1));
  const keys = [...params.keys()];
  if (keys.some((key) => key !== 'url' && key !== 'height')) return undefined;
  if (new Set(keys).size !== keys.length) return undefined;
  const url = webUrl(params.get('url'));
  if (!url) return undefined;
  const height = params.get('height');
  if (height !== null && !/^\d{1,5}$/.test(height)) return undefined;
  return { url, height: webEmbedHeight(height ?? DEFAULT_WEB_EMBED_HEIGHT) };
}

/** The name an embed goes by: the site's host, without `www.`. */
export function webEmbedSite(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}
