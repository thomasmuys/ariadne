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
  // Only an <img> (as browsers add when copying an image) and no other
  // text. The browser's parser reads the markup, so no tag trick hides text.
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  return body.textContent.trim() === '' ? files : [];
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
