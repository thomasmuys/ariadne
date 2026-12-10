import { z } from 'zod';

/*
 * What kind of file the host stores, read from its first bytes. The type
 * decides how a page shows it and how the app serves it, so it never comes
 * from a file's name or a label a client sends.
 */

/** Image types pages can hold. SVG is left out: it can carry scripts. */
export const IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] as const;
export const ImageType = z.enum(IMAGE_TYPES);
export type ImageType = z.infer<typeof ImageType>;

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

/** Types a page shows inline: images, PDFs, sound and video. */
const SHOWN_TYPES = [
  ...IMAGE_TYPES,
  'application/pdf',
  'audio/mpeg',
  'audio/aac',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/flac',
  'video/mp4',
  'video/webm',
] as const;

/** Every file the host does not recognise: kept, but never shown. */
export const UNKNOWN_FILE_TYPE = 'application/octet-stream';

export const StoredFileType = z.enum([...SHOWN_TYPES, UNKNOWN_FILE_TYPE]);
export type StoredFileType = z.infer<typeof StoredFileType>;

/** How a page shows a file. */
export type FileKind = 'image' | 'pdf' | 'audio' | 'video' | 'other';

/** The kind of a stored file's type; anything unexpected is `other`. */
export function fileKind(type: unknown): FileKind {
  if (typeof type !== 'string') return 'other';
  if ((IMAGE_TYPES as readonly string[]).includes(type)) return 'image';
  if (type === 'application/pdf') return 'pdf';
  const shown = (SHOWN_TYPES as readonly string[]).includes(type);
  if (shown && type.startsWith('audio/')) return 'audio';
  if (shown && type.startsWith('video/')) return 'video';
  return 'other';
}

const ascii = (bytes: Uint8Array, at: number, text: string) =>
  [...text].every((char, i) => bytes[at + i] === char.charCodeAt(0));

/** Brands of MP4 files that hold only sound (iTunes audio and books). */
const AUDIO_MP4_BRANDS = ['M4A ', 'M4B ', 'M4P '];
/** Brands of MP4 video that Chromium plays. */
const VIDEO_MP4_BRANDS = [
  'isom',
  'iso2',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'dash',
];

/** An MPEG audio frame (MP3) or ADTS (AAC) header at the start. */
function sniffMpegAudio(bytes: Uint8Array): StoredFileType | undefined {
  if (ascii(bytes, 0, 'ID3')) return 'audio/mpeg';
  const [first, second] = [bytes[0], bytes[1]];
  if (first !== 0xff || second === undefined || (second & 0xe0) !== 0xe0) {
    return undefined;
  }
  // Layer bits 00 are reserved in MPEG audio and mark ADTS (AAC) instead.
  return (second & 0x06) === 0 ? 'audio/aac' : 'audio/mpeg';
}

/** The type the bytes actually are; unknown files are UNKNOWN_FILE_TYPE. */
export function sniffFileType(bytes: Uint8Array): StoredFileType {
  const image = sniffImageType(bytes);
  if (image) return image;
  if (ascii(bytes, 0, '%PDF-')) return 'application/pdf';
  if (ascii(bytes, 4, 'ftyp')) {
    const brand = (list: string[]) => list.some((b) => ascii(bytes, 8, b));
    if (brand(AUDIO_MP4_BRANDS)) return 'audio/mp4';
    // HEIC, AVIF, QuickTime and 3GP share the box but no player here.
    if (brand(VIDEO_MP4_BRANDS)) return 'video/mp4';
    return UNKNOWN_FILE_TYPE;
  }
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WAVE')) return 'audio/wav';
  if (ascii(bytes, 0, 'OggS')) return 'audio/ogg';
  if (ascii(bytes, 0, 'fLaC')) return 'audio/flac';
  if (ascii(bytes, 0, '\x1a\x45\xdf\xa3')) return 'video/webm';
  return sniffMpegAudio(bytes) ?? UNKNOWN_FILE_TYPE;
}

/** Name of the page block that holds a stored file other than an image. */
export const FILE_NODE = 'file';

/** Longest file name a file block keeps; names come from pasted HTML and agents too. */
export const MAX_FILE_NAME_CHARS = 255;

const KB = 1024;
const MB = 1024 * KB;
const GB = 1024 * MB;

/** "850 KB", "2.4 MB", "85 MB", "1.2 GB": a size in calm, rounded steps. */
export function sizeLabel(bytes: number): string {
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / KB))} KB`;
  const [value, unit] = bytes < GB ? [bytes / MB, 'MB'] : [bytes / GB, 'GB'];
  return `${value < 9.95 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}
