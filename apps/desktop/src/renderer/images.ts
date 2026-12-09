import {
  MAX_FILE_BYTES,
  sniffImageType,
  type ImageType,
} from '@ariadne/contracts';

/** Longest side, in pixels, of an image that gets shrunk before upload. */
export const MAX_IMAGE_SIDE = 2560;

/** The size that fits `width` x `height` within `max` on both sides. */
export function fitWithin(
  width: number,
  height: number,
  max: number,
): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Makes an image ready to store: kept as it is when the host can take it,
 * otherwise re-encoded as WebP and shrunk to MAX_IMAGE_SIDE. Animated GIFs
 * can't be re-encoded without losing the animation, so a large one fails.
 */
export async function prepareImage(
  file: File,
): Promise<{ type: ImageType; bytes: Uint8Array }> {
  // Go by the bytes: a file's type comes from its name and can be wrong.
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const type = sniffImageType(head);
  if (type && file.size <= MAX_FILE_BYTES) {
    const bitmap = await createImageBitmap(file).catch(() => undefined);
    const fits =
      bitmap && Math.max(bitmap.width, bitmap.height) <= MAX_IMAGE_SIDE * 1.6;
    bitmap?.close();
    if (fits || type === 'image/gif') {
      return { type, bytes: new Uint8Array(await file.arrayBuffer()) };
    }
  }
  if (type === 'image/gif') {
    throw new Error('GIFs larger than 5 MB are not supported yet.');
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('This image could not be read.');
  });
  const size = fitWithin(bitmap.width, bitmap.height, MAX_IMAGE_SIDE);
  const canvas = new OffscreenCanvas(size.width, size.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({
    type: 'image/webp',
    quality: 0.85,
  });
  if (blob.size > MAX_FILE_BYTES) {
    throw new Error('This image is too large to store.');
  }
  return {
    type: 'image/webp',
    bytes: new Uint8Array(await blob.arrayBuffer()),
  };
}
