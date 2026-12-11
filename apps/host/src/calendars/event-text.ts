import { MAX_EVENT_DESCRIPTION } from '@ariadne/contracts';

/** The most of a feed's description read at all; the rest is dropped. */
const MAX_RAW = 100_000;
/** The most of one tag read for its link. */
const MAX_TAG = 4000;

/** Tags that start a new line in the text. */
const BREAKS = new Set([
  'br',
  'p',
  'div',
  'tr',
  'table',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'blockquote',
  'pre',
]);
/** Tags whose content is never text. */
const HIDDEN = new Set(['script', 'style', 'head', 'title']);

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Whether `text` holds HTML markup rather than plain text. */
function looksLikeHtml(text: string): boolean {
  return /<\/?(a|b|i|u|p|br|div|span|ul|ol|li|html|body|strong|em|table|font)\b[^<>]{0,2000}>/i.test(
    text.slice(0, MAX_RAW),
  );
}

/** Text with HTML's character references turned back into characters. */
function decode(text: string): string {
  return text.replace(
    /&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi,
    (whole, name: string) => {
      if (name.startsWith('#')) {
        const code =
          name[1] === 'x' || name[1] === 'X'
            ? Number.parseInt(name.slice(2), 16)
            : Number.parseInt(name.slice(1), 10);
        return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
          ? String.fromCodePoint(code)
          : '';
      }
      return NAMED[name.toLowerCase()] ?? whole;
    },
  );
}

/** Text between tags: its spaces and line breaks count as one space. */
const textOf = (chunk: string) => decode(chunk.replace(/\s+/g, ' '));

/** The web address a link tag points at, if it is one. */
function hrefOf(tag: string): string | undefined {
  const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(
    tag.slice(0, MAX_TAG),
  )?.[1];
  if (!href) return undefined;
  const link = decode(href);
  return /^https?:\/\//i.test(link) ? link : undefined;
}

/** What `htmlToText` has written so far, and the link it is inside. */
interface Reading {
  out: string;
  /** Where the open link's text starts in `out`, and its address. */
  link: { from: number; href: string } | undefined;
}

/** Writes what a tag means for the text: a line break, a bullet, a link. */
function readTag(reading: Reading, tag: string): void {
  const ending = tag.startsWith('/');
  const name = /^\/?([a-z][a-z0-9]*)/i.exec(tag)?.[1]?.toLowerCase() ?? '';
  if (name === 'li') {
    if (!ending) reading.out += '\n• ';
  } else if (BREAKS.has(name)) {
    reading.out += '\n';
  } else if (name === 'a' && !ending) {
    const href = hrefOf(tag);
    reading.link = href ? { from: reading.out.length, href } : undefined;
  } else if (name === 'a' && reading.link) {
    const { from, href } = reading.link;
    if (!reading.out.slice(from).includes(href)) reading.out += ` (${href})`;
    reading.link = undefined;
  }
}

/**
 * The text of an HTML description: tags dropped, lines kept, and each link
 * whose text doesn't show its address followed by it in brackets, so the
 * details view can make it clickable. Reads the markup once, front to back,
 * whatever it holds: an unclosed tag ends the reading.
 */
export function htmlToText(html: string): string {
  const source = html.slice(0, MAX_RAW);
  const lower = source.toLowerCase();
  const reading: Reading = { out: '', link: undefined };
  let at = 0;
  while (at < source.length) {
    const open = source.indexOf('<', at);
    reading.out += textOf(source.slice(at, open < 0 ? undefined : open));
    if (open < 0) break;
    // "Price < 5": a `<` that starts no tag is text.
    if (!/[a-z/!]/i.test(source.charAt(open + 1))) {
      reading.out += '<';
      at = open + 1;
      continue;
    }
    const close = source.indexOf('>', open + 1);
    if (close < 0) break;
    const tag = source.slice(open + 1, close);
    at = close + 1;
    const hidden = /^([a-z]+)/i.exec(tag)?.[1]?.toLowerCase() ?? '';
    if (HIDDEN.has(hidden)) {
      // Skip to its end tag: what is inside is never text.
      const end = lower.indexOf(`</${hidden}`, at);
      if (end < 0) break;
      at = end;
    } else {
      readTag(reading, tag);
    }
  }
  return reading.out;
}

/**
 * An event's description as the details view shows it: plain text with
 * its lines, links as addresses, at most `MAX_EVENT_DESCRIPTION`
 * characters. `html` is the feed's HTML copy (Outlook's `X-ALT-DESC`),
 * read when the plain one is empty.
 */
export function descriptionText(plain: string, html = ''): string {
  const raw = plain.trim() ? plain : html;
  const text = looksLikeHtml(raw) ? htmlToText(raw) : raw.slice(0, MAX_RAW);
  return (
    text
      .replace(/\r\n?/g, '\n')
      // Line by line: a regex over a long run of spaces would read it again
      // and again.
      .split('\n')
      .map((line) => line.trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, MAX_EVENT_DESCRIPTION)
      .trimEnd()
  );
}
