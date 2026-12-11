import { outsideLink } from './links.ts';
import { MailMessageId, MessageIdHeader } from './mail.ts';

/*
 * The addresses a message's HTML is shown from in the desktop app, and the
 * links inside it, which go through the app rather than the frame.
 */

/** URL scheme the desktop app shows a message's HTML from, in a sandbox. */
export const MAIL_URL_SCHEME = 'ariadne-mail';

/** The address a frame shows a message's HTML from. */
export function mailUrl(id: MailMessageId, images: boolean): string {
  return `${MAIL_URL_SCHEME}://message/${id}${images ? '?images=1' : ''}`;
}

/** The message and image choice in a URL made by `mailUrl`. */
export function mailFromUrl(
  url: string,
): { id: MailMessageId; images: boolean } | undefined {
  const prefix = `${MAIL_URL_SCHEME}://message/`;
  if (!url.startsWith(prefix)) return undefined;
  const [path = '', query] = url.slice(prefix.length).split('?', 2);
  if (!/^\d{1,15}$/.test(path)) return undefined;
  const id = MailMessageId.safeParse(Number(path));
  if (!id.success) return undefined;
  return { id: id.data, images: query === 'images=1' };
}

const LINK_PREFIX = `${MAIL_URL_SCHEME}://link/?to=`;
/** Longest link URL read: every character of a 2,048 long link escaped. */
const MAX_LINK_URL_CHARS = 8_192 + LINK_PREFIX.length;

/**
 * A link inside a message, sent through the scheme so the app sees the
 * click and opens `target` outside the message.
 */
export function mailLinkUrl(target: string): string {
  return `${LINK_PREFIX}${encodeURIComponent(target)}`;
}

/** The web or mailto address in a URL made by `mailLinkUrl`, as `outsideLink` keeps it, or undefined. */
export function mailLinkTarget(url: string): string | undefined {
  // Capped before decoding: the URL comes from a message.
  if (!url.startsWith(LINK_PREFIX) || url.length > MAX_LINK_URL_CHARS)
    return undefined;
  let target: string;
  try {
    target = decodeURIComponent(url.slice(LINK_PREFIX.length));
  } catch {
    return undefined;
  }
  return outsideLink(target)?.url;
}

/** How a page links to a message: `[Subject](ariadne:mail/<Message-ID>)`. */
export const MESSAGE_LINK_PREFIX = 'ariadne:mail/';

/**
 * The link to a message, its Message-ID without the brackets and encoded,
 * parentheses too, so the address cannot end a Markdown link early.
 */
export function messageLinkHref(messageId: string): string {
  const encoded = encodeURIComponent(messageId.slice(1, -1)).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${MESSAGE_LINK_PREFIX}${encoded}`;
}

/** The Message-ID in a link made by `messageLinkHref`, or undefined. */
export function messageIdFromLink(href: string): string | undefined {
  if (!href.startsWith(MESSAGE_LINK_PREFIX) || href.length > 2_000)
    return undefined;
  let bare: string;
  try {
    bare = decodeURIComponent(href.slice(MESSAGE_LINK_PREFIX.length));
  } catch {
    return undefined;
  }
  const id = `<${bare}>`;
  return MessageIdHeader.safeParse(id).success ? id : undefined;
}
