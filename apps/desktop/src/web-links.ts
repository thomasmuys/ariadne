/**
 * Which outside addresses the app's windows may reach. Pages embed video
 * players; everything else stays out of the app shell.
 */

/** The app's id, sent as the Referer that video players require of apps. */
export const APP_REFERER = 'https://dev.ariadne.desktop/';

/** Requests that get `APP_REFERER`, in Electron's URL pattern syntax. */
export const PLAYER_URLS = [
  'https://www.youtube-nocookie.com/*',
  'https://player.vimeo.com/*',
];

const PLAYER_ORIGINS = new Set([
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
]);
const VIDEO_SITES = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'vimeo.com',
  'www.vimeo.com',
]);

/** An http(s) link. */
export function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** A page on a video site, as players link to. */
export function isVideoSiteUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && VIDEO_SITES.has(parsed.hostname);
  } catch {
    return false;
  }
}

/** A page inside an embedded video player. */
export function isPlayerUrl(url: string): boolean {
  try {
    return PLAYER_ORIGINS.has(new URL(url).origin);
  } catch {
    return false;
  }
}
