import { MAX_ADDRESS_LENGTH } from './browser-state.ts';

/** Where words typed in the address bar are searched. */
export const SEARCH_URL = 'https://duckduckgo.com/?q=';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An http(s) URL, normalised, or undefined. */
export function webUrl(text: string): string | undefined {
  try {
    const url = new URL(text);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** Whether `text` (no scheme, no spaces) names a host, like `example.com/a`. */
function looksLikeHost(text: string): boolean {
  if (/\s/.test(text)) return false;
  const href = webUrl(`https://${text}`);
  if (!href) return false;
  const { hostname, username, password } = new URL(href);
  // `mailto:me@example.com` would otherwise load example.com.
  if (username || password) return false;
  if (LOCAL_HOSTS.has(hostname)) return true;
  const dot = hostname.lastIndexOf('.');
  return dot > 0 && hostname.length - dot > 2;
}

/**
 * The page to load for what was typed in the address bar: a web address as
 * is, a bare host over https (http for this computer), anything else as a
 * search. Undefined for empty text.
 */
export function addressUrl(typed: string): string | undefined {
  const text = typed.slice(0, MAX_ADDRESS_LENGTH).trim();
  if (!text) return undefined;
  if (/^https?:\/\//i.test(text)) {
    return webUrl(text) ?? SEARCH_URL + encodeURIComponent(text);
  }
  if (looksLikeHost(text)) {
    const local = LOCAL_HOSTS.has(new URL(`http://${text}`).hostname);
    return webUrl(`${local ? 'http' : 'https'}://${text}`);
  }
  return SEARCH_URL + encodeURIComponent(text);
}
