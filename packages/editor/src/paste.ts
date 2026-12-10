import { webUrl } from '@ariadne/contracts';
import { parseVideoUrl } from './video.ts';

/* What a paste or drop holds: images, one link or one video link. */

/** The image files in a paste or drop, in order. */
export function imageFiles(list: Iterable<File> | null | undefined): File[] {
  return [...(list ?? [])].filter((file) => file.type.startsWith('image/'));
}

/**
 * True when a paste is just an image. Office apps put a picture of the copied
 * cells or text next to the real content: that paste must stay text.
 */
export function isImageOnlyPaste(data: DataTransfer | null): boolean {
  if (!data || imageFiles(data.files).length === 0) return false;
  if (data.getData('text/plain').trim()) return false;
  const html = data.getData('text/html');
  if (!html) return true;
  // Only an <img> (as browsers add when copying an image) and no other text.
  const text = html
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();
  return text === '';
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
