import { MAX_PICTURE_BYTES, MAX_PICTURE_SIDE } from '@ariadne/contracts';

/** The side lengths a picture of `width` × `height` is scaled down to. */
export function fittedSize(
  width: number,
  height: number,
  most = MAX_PICTURE_SIDE,
): { width: number; height: number } {
  const scale = Math.min(1, most / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * `file` as it goes to the model: unchanged when it is small enough, else
 * scaled down to `MAX_PICTURE_SIDE` on its longest side and saved as JPEG
 * (PNG keeps its transparency when it stays small enough). Models scale
 * large pictures down themselves, so nothing they would see is lost. Where
 * the window can't draw it, the file goes as it is and the host checks it.
 */
export async function shrinkPicture(file: File): Promise<Blob> {
  if (
    typeof createImageBitmap !== 'function' ||
    typeof OffscreenCanvas !== 'function'
  )
    return file;
  const bitmap = await createImageBitmap(file).catch(() => undefined);
  if (!bitmap) return file;
  try {
    const big = Math.max(bitmap.width, bitmap.height) > MAX_PICTURE_SIDE;
    if (!big && file.size <= MAX_PICTURE_BYTES) return file;
    const { width, height } = fittedSize(bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) return file;
    if (file.type === 'image/png') {
      context.drawImage(bitmap, 0, 0, width, height);
      const png = await canvas.convertToBlob({ type: 'image/png' });
      if (png.size <= MAX_PICTURE_BYTES) return png;
    }
    // JPEG has no transparency: put it on white.
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  } finally {
    bitmap.close();
  }
}
