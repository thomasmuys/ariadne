/** The video call services whose links an event's Join button opens. */
export type CallService = 'Teams' | 'Meet' | 'Zoom' | 'Webex';

/** The longest call link kept; real ones are a few hundred characters. */
export const MAX_CALL_URL = 2000;

/** The most text looked through for a link, so a huge feed stays cheap. */
const MAX_SCAN = 50_000;

/** Each service by the sites and paths its meeting links use. */
const SERVICES: readonly {
  service: CallService;
  matches: (host: string, path: string) => boolean;
}[] = [
  {
    service: 'Teams',
    matches: (host, path) =>
      ((host === 'teams.microsoft.com' || host === 'teams.live.com') &&
        /^\/(l\/meetup-join|meet)\//.test(path)) ||
      (host.endsWith('.teams.microsoft.us') &&
        path.startsWith('/l/meetup-join/')),
  },
  {
    service: 'Meet',
    matches: (host, path) =>
      host === 'meet.google.com' &&
      /^\/[a-z]{3,}-[a-z]{3,}-[a-z]{3,}/.test(path),
  },
  {
    service: 'Zoom',
    matches: (host, path) =>
      (host === 'zoom.us' ||
        host.endsWith('.zoom.us') ||
        host === 'zoomgov.com' ||
        host.endsWith('.zoomgov.com')) &&
      /^\/(j|my|w|s|wc)\//.test(path),
  },
  {
    service: 'Webex',
    matches: (host, path) =>
      host.endsWith('.webex.com') &&
      /^\/(meet|join|j\.php|[^/]+\/j\.php)\b/i.test(path),
  },
];

/** The service a call link belongs to, or null for any other link. */
export function callServiceOf(link: string): CallService | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase();
  return (
    SERVICES.find(({ matches }) => matches(host, url.pathname))?.service ?? null
  );
}

/** Characters that end a link in running text. */
const LINK = /https:\/\/[^\s<>"'`\])}]+/gi;
/** Punctuation that ends a sentence rather than the link before it. */
const TRAILING = new Set(['.', ',', ';', ':', '!', '?']);

/** Every https link in `text`, in order, at most `MAX_SCAN` characters read. */
export function linksIn(text: string): string[] {
  const links: string[] = [];
  for (const match of text.slice(0, MAX_SCAN).matchAll(LINK)) {
    let end = match[0].length;
    while (end > 0 && TRAILING.has(match[0].charAt(end - 1))) end -= 1;
    // Out of HTML, `&amp;` between parameters is a plain `&`.
    const link = match[0].slice(0, end).replaceAll('&amp;', '&');
    if (link.length <= MAX_CALL_URL) links.push(link);
  }
  return links;
}

/**
 * The first Teams, Meet, Zoom or Webex link in `texts`, looked at in the
 * order given (the feed's own call fields first, then the location, then
 * the description), or null when none has one.
 */
export function findCallLink(texts: readonly string[]): string | null {
  for (const text of texts) {
    for (const link of linksIn(text)) {
      if (callServiceOf(link)) return link;
    }
  }
  return null;
}
