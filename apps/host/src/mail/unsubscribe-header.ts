import {
  isMailAddress,
  outsideLink,
  type MailUnsubscribe,
} from '@ariadne/contracts';

/*
 * A message's List-Unsubscribe header (RFC 2369) lists where to
 * unsubscribe, each address in angle brackets; List-Unsubscribe-Post
 * (RFC 8058) says its https address takes a one-click POST. The sender
 * writes both, so only https and mailto addresses are kept, every size is
 * capped and the reading never backtracks.
 */

/** Most of a header read: longer ones are cut there. */
const MAX_HEADER_CHARS = 8_000;
/** Most addresses read from one header. */
const MAX_ENTRIES = 8;
/** Longest subject and text of an unsubscribe mail. */
const MAX_SUBJECT_CHARS = 200;
const MAX_BODY_CHARS = 2_000;

/** The unsubscribe mail a list asks for. */
export interface UnsubscribeMail {
  to: string;
  subject: string;
  body: string;
}

/** Where a message's list takes an unsubscribe. */
export interface UnsubscribeOptions {
  listId?: string;
  /** The https address, a page or the one-click endpoint. */
  web: string | undefined;
  /** The https address takes a one-click POST. */
  oneClick: boolean;
  mail: UnsubscribeMail | undefined;
}

/** A header as mailparser keeps it: its name, lower case, and its raw line. */
interface HeaderLine {
  key: string;
  line: string;
}

/** A header's value, unfolded onto one line and capped. */
function valueOf(lines: readonly HeaderLine[], key: string): string {
  const line = lines.find((header) => header.key === key)?.line ?? '';
  return line
    .slice(line.indexOf(':') + 1, MAX_HEADER_CHARS)
    .replace(/\r?\n[ \t]*/g, ' ')
    .trim();
}

/** The addresses in angle brackets, in order, without inner spaces. */
function entries(value: string): string[] {
  const found: string[] = [];
  let at = 0;
  while (found.length < MAX_ENTRIES) {
    const open = value.indexOf('<', at);
    if (open === -1) break;
    const close = value.indexOf('>', open + 1);
    if (close === -1) break;
    found.push(value.slice(open + 1, close).replace(/\s+/g, ''));
    at = close + 1;
  }
  return found;
}

/** A text field of a mailto address, one line for the subject, capped. */
function field(url: URL, name: string, max: number, line: boolean): string {
  const value = url.searchParams.get(name) ?? '';
  const flat = line ? value.replace(/[\r\n\t]+/g, ' ') : value;
  return flat.slice(0, max).trim();
}

/** A mailto address as the mail it asks for, if it names one good address. */
function mailOf(link: string): UnsubscribeMail | undefined {
  const url = new URL(link);
  let to: string;
  try {
    // The first address only: a list names one place to write to.
    to = decodeURIComponent(url.pathname.split(',')[0] ?? '').trim();
  } catch {
    return undefined;
  }
  if (!isMailAddress(to)) return undefined;
  return {
    to,
    subject: field(url, 'subject', MAX_SUBJECT_CHARS, true),
    body: field(url, 'body', MAX_BODY_CHARS, false),
  };
}

/**
 * The first https and the first mailto address of a message's
 * List-Unsubscribe header, or undefined when it has neither.
 */
export function unsubscribeOf(
  lines: readonly HeaderLine[],
): UnsubscribeOptions | undefined {
  let web: string | undefined;
  let mail: UnsubscribeMail | undefined;
  for (const entry of entries(valueOf(lines, 'list-unsubscribe'))) {
    const link = outsideLink(entry);
    if (link?.kind === 'web' && !web && link.url.startsWith('https:'))
      web = link.url;
    else if (link?.kind === 'mail' && !mail) mail = mailOf(link.url);
  }
  if (!web && !mail) return undefined;
  const listId = /<([a-z0-9._+-]{1,255})>/i.exec(
    valueOf(lines, 'list-id'),
  )?.[1];
  const post = valueOf(lines, 'list-unsubscribe-post');
  return {
    ...(listId ? { listId: listId.toLowerCase() } : {}),
    web,
    oneClick: web !== undefined && /^List-Unsubscribe=One-Click$/i.test(post),
    mail,
  };
}

/**
 * What the reader is told of the options: the way Unsubscribe takes,
 * one-click first, then mail, the web page last, as it needs the browser.
 */
export function unsubscribeShown(
  options: UnsubscribeOptions | undefined,
): Pick<MailUnsubscribe, 'via' | 'target'> | null {
  if (!options) return null;
  const { web, oneClick, mail } = options;
  if (web && oneClick) return { via: 'one-click', target: web };
  if (mail) return { via: 'mail', target: mail.to };
  return web ? { via: 'web', target: web } : null;
}
