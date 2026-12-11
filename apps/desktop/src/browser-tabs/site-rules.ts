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

/** A host in the form URLs use (lowercase, punycode), or undefined. */
function cleanHost(text: string): string | undefined {
  if (!text || text.length > 253) return undefined;
  try {
    const { hostname, username, password, port } = new URL(`https://${text}`);
    // `a@b` or `a:1` would parse as another host than the one typed.
    if (username || password || port) return undefined;
    return hostname.replace(/\.$/, '') || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The site a rule keeps for what the user typed: a host, `*.` and a host,
 * or a whole address (its host is kept). Undefined when it names no site.
 */
export function cleanSite(text: string): string | undefined {
  let site = text.trim().toLowerCase();
  if (!site || site.length > MAX_SITE_TEXT) return undefined;
  const scheme = site.indexOf('://');
  if (scheme >= 0) {
    try {
      site = new URL(site).hostname;
    } catch {
      return undefined;
    }
  } else {
    const end = site.search(/[/?#]/);
    if (end >= 0) site = site.slice(0, end);
  }
  const wildcard = site.startsWith(WILDCARD);
  const host = cleanHost(wildcard ? site.slice(WILDCARD.length) : site);
  if (!host || host.includes('*')) return undefined;
  return wildcard ? `${WILDCARD}${host}` : host;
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
    host = new URL(link).hostname.replace(/\.$/, '');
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
