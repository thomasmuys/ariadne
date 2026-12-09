import { z } from 'zod';

/** Image types pages can hold. SVG is left out: it can carry scripts. */
export const IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] as const;
export const ImageType = z.enum(IMAGE_TYPES);
export type ImageType = z.infer<typeof ImageType>;

/**
 * Largest file the host stores, in bytes. Its base64 form must fit in one
 * WebSocket message (8 MiB) with room to spare.
 */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_BASE64 = Math.ceil(MAX_FILE_BYTES / 3) * 4;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The image type the bytes actually are, from their first bytes. */
export function sniffImageType(bytes: Uint8Array): ImageType | undefined {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return 'image/png';
  }
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return undefined;
}

export const FileId = z.uuid();
export type FileId = z.infer<typeof FileId>;

/** URL scheme the desktop app serves stored files from. */
export const FILE_URL_SCHEME = 'ariadne-file';

/** The URL a page uses to show a stored file. */
export function fileUrl(id: FileId): string {
  return `${FILE_URL_SCHEME}://files/${id}`;
}

/** The file id in a URL made by `fileUrl`, or undefined for anything else. */
export function fileIdFromUrl(url: string): FileId | undefined {
  const prefix = `${FILE_URL_SCHEME}://files/`;
  if (!url.startsWith(prefix)) return undefined;
  const parsed = FileId.safeParse(url.slice(prefix.length));
  return parsed.success ? parsed.data : undefined;
}

export const FileMethods = {
  /** Stores an image. The same bytes stored twice share one id. */
  'files.upload': {
    params: z.object({
      type: ImageType,
      data: z.string().min(1).max(MAX_FILE_BASE64).regex(BASE64),
    }),
    result: z.object({ id: FileId }),
  },
  /** A stored file's bytes, base64-encoded. */
  'files.get': {
    params: z.object({ id: FileId }),
    result: z.object({ type: ImageType, data: z.string().regex(BASE64) }),
  },
} as const;
