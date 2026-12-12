import { webUrl } from '@ariadne/contracts';
import { parseVideoUrl } from './video.ts';

/* What a paste or drop holds: files, one link or one video link. */

/**
 * The files in a paste that is just files, in order; none for any other
 * paste. Office apps put a picture of the copied cells or text next to the
 * real content: that paste must stay text.
 */
export function pastedFiles(data: DataTransfer | null): File[] {
  const files = [...(data?.files ?? [])];
  if (!data || files.length === 0) return [];
  if (data.getData('text/plain').trim()) return [];
  const html = data.getData('text/html');
  if (!html) return files;
  // Only an <img> (as browsers add when copying an image) and no other text.
  return hasText(html) ? [] : files;
}

/**
 * Whether HTML has any text outside its tags and comments. A `>` inside a
 * quoted attribute stays part of its tag. Not a DOMParser: one in the main
 * window breaks its `style-src` policy on pasted `style` attributes (#824).
 */
function hasText(html: string): boolean {
  let at = 0;
  while (at < html.length) {
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4);
      if (end === -1) return false;
      at = end + 3;
    } else if (html[at] === '<') {
      at = tagEnd(html, at + 1);
    } else if (html.startsWith('&nbsp;', at)) {
      at += 6;
    } else if (/\s/.test(html[at]!)) {
      at += 1;
    } else {
      return true;
    }
  }
  return false;
}

/** Where the tag that starts before `from` ends, past its `>`. */
function tagEnd(html: string, from: number): number {
  let at = from;
  while (at < html.length && html[at] !== '>') {
    const quote = html[at];
    if (quote === '"' || quote === "'") {
      const close = html.indexOf(quote, at + 1);
      at = close === -1 ? html.length : close + 1;
    } else {
      at += 1;
    }
  }
  return at + 1;
}

/** The web link in a paste that is just one link, if any. */
export function linkOnlyPaste(data: DataTransfer | null): string | undefined {
  const text = data?.getData('text/plain').trim();
  if (!text || /\s/.test(text)) return undefined;
  return webUrl(text);
}

/** The video in a paste that is just one video link, if any. */
export function videoOnlyPaste(data: DataTransfer | null) {
  const text = data?.getData('text/plain').trim();
  if (!text || /\s/.test(text)) return undefined;
  return parseVideoUrl(text);
}
