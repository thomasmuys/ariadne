import {
  isMailAddress,
  MAIL_URL_SCHEME,
  MAX_MAIL_FIELD_CHARS,
  MAX_MAIL_RECIPIENTS,
  mailLinkUrl,
  MessageIdHeader,
  type MailAddress,
} from '@ariadne/contracts';
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import sanitizeHtml from 'sanitize-html';
import {
  unsubscribeOf,
  type UnsubscribeOptions,
} from './unsubscribe-header.ts';

/*
 * Everything in a message is untrusted: the sender writes every header and
 * every byte of the body. Fields shown on one line are cleaned and capped,
 * and HTML is sanitised here before the app shows it in a sandboxed frame
 * that also blocks scripts and the network (see mail-scheme.ts).
 */

/** Longest text body the reader gets, in characters. */
const MAX_MAIL_TEXT_CHARS = 200_000;

/** Largest sanitised HTML the reader gets, in characters. */
const MAX_MAIL_HTML_CHARS = 1_000_000;

/** HTML longer than this is not turned into text when there is no text part. */
const MAX_HTML_TO_TEXT = 2_000_000;

/** Line breaks, other control characters and bidi overrides. */
const UNSAFE_IN_LINE =
  // eslint-disable-next-line no-control-regex -- control characters are what it removes
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g;

/** A header value as one line: no control characters, spaces squeezed, capped. */
export function oneLine(value: string | undefined): string {
  return (value ?? '')
    .slice(0, MAX_MAIL_FIELD_CHARS * 4)
    .replace(UNSAFE_IN_LINE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_MAIL_FIELD_CHARS);
}

/** What the inbox list keeps of a message's headers. */
export interface MailHeaders {
  from: MailAddress;
  subject: string;
  /** From the Date header, or undefined when it is missing or unreadable. */
  date: Date | undefined;
  /** The Message-ID header, or undefined when it is missing or malformed. */
  messageId: string | undefined;
  /** The In-Reply-To header's Message-ID, if well-formed. */
  inReplyTo: string | undefined;
  /** The References header's Message-IDs, oldest first, capped. */
  references: string[];
  /** To and Cc on one line. */
  recipients: string;
}

function firstAddress(from: AddressObject | undefined): MailAddress {
  const first = from?.value[0];
  return {
    name: oneLine(first?.name),
    address: oneLine(first?.address),
  };
}

type AddressHeader = AddressObject | AddressObject[] | undefined;

/** Each address in a header, groups (`Team: a, b;`) opened to their members. */
function eachAddress(header: AddressHeader) {
  if (!header) return [];
  const objects = Array.isArray(header) ? header : [header];
  return objects
    .flatMap((object) => object.value)
    .flatMap((address) => address.group ?? [address]);
}

/** Addresses on one line, as `Ann <ann@example.com>, bob@example.com`. */
function addressList(to: AddressHeader): string {
  const each = eachAddress(to)
    .map(({ name, address }) =>
      name && address ? `${name} <${address}>` : name || address || '',
    )
    .filter(Boolean);
  return oneLine(each.join(', '));
}

/**
 * The Date header, or undefined when it is missing or unreadable: mailparser
 * puts the current time in for those, which would sort them first.
 */
function headerDate(parsed: ParsedMail): Date | undefined {
  const line = parsed.headerLines.find((header) => header.key === 'date');
  const raw = line?.line.slice(line.line.indexOf(':') + 1).trim();
  if (!raw || Number.isNaN(Date.parse(raw))) return undefined;
  return parsed.date && !Number.isNaN(parsed.date.getTime())
    ? parsed.date
    : undefined;
}

/** Reads the headers the inbox list shows. */
export async function parseHeaders(raw: Buffer): Promise<MailHeaders> {
  const parsed = await simpleParser(raw, {
    skipHtmlToText: true,
    skipTextToHtml: true,
  });
  return {
    from: firstAddress(parsed.from),
    subject: oneLine(parsed.subject),
    date: headerDate(parsed),
    messageId: messageIdOf(parsed.messageId),
    inReplyTo: inReplyTo(parsed),
    references: referencesOf(parsed),
    recipients: oneLine(
      [addressList(parsed.to), addressList(parsed.cc)]
        .filter(Boolean)
        .join(', '),
    ),
  };
}

/** The In-Reply-To header's first Message-ID, if well-formed. */
function inReplyTo(parsed: ParsedMail): string | undefined {
  // mailparser keeps the header as written, which may hold several ids.
  const first = /<[^<>\s]+>/.exec(parsed.inReplyTo ?? '')?.[0];
  return first === undefined ? undefined : messageIdOf(first);
}

/**
 * The mail addresses in a header, each with its name on one line, at most
 * as many as a mail can go to. Entries that are not one address (an empty
 * group, a typo) are left out, so a reply never goes to them.
 */
function mailAddresses(header: AddressHeader): MailAddress[] {
  const found: MailAddress[] = [];
  for (const { name, address } of eachAddress(header)) {
    if (found.length >= MAX_MAIL_RECIPIENTS) break;
    const bare = (address ?? '').trim();
    if (isMailAddress(bare)) found.push({ name: oneLine(name), address: bare });
  }
  return found;
}

/** What a reply needs from the message it answers. */
export interface MailThread {
  /** The Reply-To address, if the message names one. */
  replyTo: MailAddress | undefined;
  /** Who it went to, To and Cc apart, for Reply all. */
  to: MailAddress[];
  cc: MailAddress[];
  messageId: string | undefined;
  /** The message's own References, oldest first, capped. */
  references: string[];
}

/** A message's body as the reader shows it. */
export interface MailBody {
  /** To and Cc on one line each, as the reader shows them. */
  to: string;
  cc: string;
  text: string;
  html: string | null;
  remoteImages: boolean;
  thread: MailThread;
  /** Where its List-Unsubscribe header says to unsubscribe, if anywhere. */
  unsubscribe: UnsubscribeOptions | undefined;
}

/** A Message-ID as it goes in a header: one `<…>` without spaces. */
const isMessageId = (id: string) => MessageIdHeader.safeParse(id).success;

/** The message's Message-ID, if it has a well-formed one. */
function messageIdOf(id: string | undefined): string | undefined {
  return id !== undefined && isMessageId(id) ? id : undefined;
}
/** Most References a reply carries on. */
const MAX_REFERENCES = 20;

/** The References header's well-formed Message-IDs, the newest kept. */
function referencesOf(parsed: ParsedMail): string[] {
  const references = Array.isArray(parsed.references)
    ? parsed.references
    : parsed.references
      ? [parsed.references]
      : [];
  return references.filter(isMessageId).slice(-MAX_REFERENCES);
}

function thread(parsed: ParsedMail): MailThread {
  const replyTo = parsed.replyTo ? firstAddress(parsed.replyTo) : undefined;
  return {
    replyTo: replyTo?.address ? replyTo : undefined,
    to: mailAddresses(parsed.to),
    cc: mailAddresses(parsed.cc),
    messageId: messageIdOf(parsed.messageId),
    references: referencesOf(parsed),
  };
}

/** Reads a message's source: its text and safe HTML. */
export async function parseBody(source: Buffer): Promise<MailBody> {
  const parsed = await simpleParser(source, {
    skipTextToHtml: true,
    skipTextLinks: true,
    maxHtmlLengthToParse: MAX_HTML_TO_TEXT,
  });
  const safe = parsed.html ? safeHtml(parsed.html) : undefined;
  return {
    to: addressList(parsed.to),
    cc: addressList(parsed.cc),
    text: (parsed.text ?? '').slice(0, MAX_MAIL_TEXT_CHARS),
    html: safe && safe.html.length <= MAX_MAIL_HTML_CHARS ? safe.html : null,
    remoteImages: safe?.remoteImages ?? false,
    thread: thread(parsed),
    unsubscribe: unsubscribeOf(parsed.headerLines),
  };
}

const REMOTE = /^\s*(https?:)?\/\//i;
/** A CSS `url(...)` that points at the web. Linear: no nested repeats. */
const REMOTE_CSS_URL = /url\(\s*['"]?(https?:)?\/\//i;

/**
 * Mail HTML with only what reading needs: no scripts, frames, forms or
 * event handlers, links that go through the app, and a flag for
 * images and backgrounds loaded from the web. The frame's policy is what
 * keeps those from loading until the user asks.
 */
export function safeHtml(html: string): {
  html: string;
  remoteImages: boolean;
} {
  let remoteImages = false;
  const remote = (value: string | undefined) => {
    if (value && REMOTE.test(value)) remoteImages = true;
  };
  const clean = sanitizeHtml(html, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      'img',
      'style',
      'center',
      'font',
      'span',
    ],
    // Needed for `<style>`, which mail is laid out with. Safe here: the
    // frame runs no scripts and loads nothing its policy does not allow.
    allowVulnerableTags: true,
    allowedAttributes: {
      '*': [
        'style',
        'class',
        'align',
        'valign',
        'width',
        'height',
        'bgcolor',
        'color',
        'border',
        'cellpadding',
        'cellspacing',
        'dir',
        'lang',
        'title',
      ],
      a: ['href', 'name'],
      img: ['src', 'alt'],
      font: ['face', 'size'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    allowedSchemes: [],
    allowedSchemesByTag: {
      a: [MAIL_URL_SCHEME],
      img: ['http', 'https', 'data'],
    },
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    transformTags: {
      // The frame opens nothing itself: a click goes through the app,
      // which opens the link in the default browser.
      a: (tagName, attribs) => {
        const { href, ...rest } = attribs;
        const target = href?.trim();
        return {
          tagName,
          attribs:
            target && /^(https?:\/\/|mailto:)/i.test(target)
              ? { ...rest, href: mailLinkUrl(target) }
              : rest,
        };
      },
    },
    exclusiveFilter: (frame) => {
      if (frame.tag === 'img') remote(frame.attribs.src);
      if (frame.attribs.style && REMOTE_CSS_URL.test(frame.attribs.style))
        remoteImages = true;
      if (frame.tag === 'style' && REMOTE_CSS_URL.test(frame.text))
        remoteImages = true;
      return false;
    },
  });
  return { html: clean, remoteImages };
}
