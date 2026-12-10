import {
  MAIL_URL_SCHEME,
  mailFromUrl,
  mailLinkTarget,
} from '@ariadne/contracts';

/*
 * A message's HTML shows in a frame from ariadne-mail://, sandboxed with no
 * scripts, forms or popups. Its policy lets it load nothing but its own
 * inline styles and data: images, plus images from the web once the user
 * asks for them. Links in it are rewritten by the host to go through this
 * scheme, so main sees each click and opens it where Settings › Browser
 * says (Ariadne's own tabs or the system browser).
 */

/** The Content-Security-Policy a message is served with. */
export function mailPolicy(images: boolean): string {
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src data:${images ? ' https: http:' : ''}`,
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    'sandbox',
  ].join('; ');
}

/** What a message frame may do when it navigates to `to`. */
export type MailNavigation =
  | { kind: 'allow' }
  | { kind: 'block' }
  /** A link the user clicked: open it outside the message. */
  | { kind: 'open'; url: string };

/**
 * A frame that shows a message only ever shows messages; a click on one
 * of its links opens the link outside the frame instead.
 */
export function mailNavigation(
  from: string | undefined,
  to: string,
): MailNavigation {
  if (!from?.startsWith(`${MAIL_URL_SCHEME}:`)) return { kind: 'allow' };
  if (mailFromUrl(to)) return { kind: 'allow' };
  const link = mailLinkTarget(to);
  return link ? { kind: 'open', url: link } : { kind: 'block' };
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * The page a message's frame shows: its sanitised HTML, or its text when
 * it has none. Mail is written for a light page, so the frame keeps one in
 * both themes, as mail apps do.
 */
export function mailPage(message: {
  html: string | null;
  text: string;
}): string {
  const body =
    message.html ??
    `<pre style="white-space: pre-wrap; font: inherit">${escapeHtml(message.text)}</pre>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>:root { color-scheme: light; } body { margin: 16px; font: 14px/1.5 system-ui, sans-serif; color: #1f2328; background: #fff; overflow-wrap: break-word; } img { max-width: 100%; height: auto; }</style></head><body>${body}</body></html>`;
}
