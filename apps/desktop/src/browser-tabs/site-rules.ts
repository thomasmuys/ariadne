/**
 * Site rules: which profile opens links from other apps to a site, so a
 * link to `*.contoso.com` in a work chat opens signed in to Work. Pure, so
 * the renderer shows the same names main matches on.
 */

/** Links to `site` from other apps open in `profile`. */
export interface SiteRule {
  /** `contoso.com` for that host only, `*.contoso.com` for it and every subdomain. */
  site: string;
  profile: string;
}

/** Most rules one install keeps. */
export const MAX_SITE_RULES = 50;
/** Longest site a rule names, as typed (a host is at most 253). */
export const MAX_SITE_TEXT = 300;

const WILDCARD = '*.';

/** Longest host DNS allows, and longest part of one. */
const MAX_HOST = 253;
const MAX_LABEL = 63;

/**
 * A host in the form URLs use (lowercase, punycode), or undefined when it
 * is not one DNS allows: cleaned rules stay short, so the profiles file
 * always holds them all.
 */
function cleanHost(text: string): string | undefined {
  if (!text || text.length > MAX_SITE_TEXT) return undefined;
  let host: string;
  try {
    const { hostname, username, password, port } = new URL(`https://${text}`);
    // `a@b` or `a:1` would parse as another host than the one typed.
    if (username || password || port) return undefined;
    host = hostname.replace(/\.+$/, '');
  } catch {
    return undefined;
  }
  if (!host || host.length > MAX_HOST) return undefined;
  const labels = host.split('.');
  if (labels.some((label) => !label || label.length > MAX_LABEL)) {
    return undefined;
  }
  return host;
}

/** An IP address, as URLs write one (`127.0.0.1`, `[::1]`). */
const isIpAddress = (host: string) =>
  host.startsWith('[') || /^[\d.]+$/.test(host);

/**
 * The site a rule keeps for what the user typed: a host, `*.` and a host,
 * or a whole address (its host is kept). Undefined when it names no site,
 * or for `*.` before an address or a bare ending like `com`, which would
 * send most of the web to one profile.
 */
export function cleanSite(text: string): string | undefined {
  let site = text.trim().toLowerCase();
  if (!site || site.length > MAX_SITE_TEXT) return undefined;
  const scheme = site.indexOf('://');
  // A pasted address keeps its host; who it signs in as and its port go.
  if (scheme >= 0) site = site.slice(scheme + 3).replace(/^[^/?#]*@/, '');
  const end = site.search(/[/?#]/);
  if (end >= 0) site = site.slice(0, end);
  if (scheme >= 0) site = site.replace(/:\d*$/, '');
  const wildcard = site.startsWith(WILDCARD);
  const host = cleanHost(wildcard ? site.slice(WILDCARD.length) : site);
  if (!host || host.includes('*')) return undefined;
  if (!wildcard) return host;
  if (!host.includes('.') || isIpAddress(host)) return undefined;
  return `${WILDCARD}${host}`;
}

/** Whether a rule's site covers `host`. */
function covers(site: string, host: string): boolean {
  if (!site.startsWith(WILDCARD)) return site === host;
  const base = site.slice(WILDCARD.length);
  return host === base || host.endsWith(`.${base}`);
}

/** How closely a rule names a host: an exact host beats any `*.`. */
const closeness = (site: string) =>
  site.startsWith(WILDCARD) ? site.length : Infinity;

/**
 * The profile a link from another app opens in: the closest rule's
 * (`mail.contoso.com` before `*.contoso.com` before `*.com`), or undefined
 * when no rule covers it.
 */
export function profileForLink(
  link: string,
  rules: readonly SiteRule[],
): string | undefined {
  let host: string;
  try {
    host = new URL(link).hostname.replace(/\.+$/, '');
  } catch {
    return undefined;
  }
  let best: SiteRule | undefined;
  for (const rule of rules) {
    if (!covers(rule.site, host)) continue;
    if (!best || closeness(rule.site) > closeness(best.site)) best = rule;
  }
  return best?.profile;
}
