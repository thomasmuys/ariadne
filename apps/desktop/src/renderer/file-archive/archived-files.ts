import {
  fileUrl,
  sizeLabel,
  type ArchivedFile,
  type StoredFileType,
} from '@ariadne/contracts';
import type { ArchivedFileChoice } from '@ariadne/editor';
import { runTime } from '../runs/run-time.ts';

/** What each type is called in the archive, and the extension it opens with. */
const TYPES: Record<StoredFileType, { label: string; extension: string }> = {
  'image/png': { label: 'PNG image', extension: 'png' },
  'image/jpeg': { label: 'JPEG image', extension: 'jpg' },
  'image/gif': { label: 'GIF image', extension: 'gif' },
  'image/webp': { label: 'WebP image', extension: 'webp' },
  'application/pdf': { label: 'PDF', extension: 'pdf' },
  'audio/mpeg': { label: 'MP3 sound', extension: 'mp3' },
  'audio/aac': { label: 'AAC sound', extension: 'aac' },
  'audio/mp4': { label: 'M4A sound', extension: 'm4a' },
  'audio/ogg': { label: 'Ogg sound', extension: 'ogg' },
  'audio/wav': { label: 'WAV sound', extension: 'wav' },
  'audio/flac': { label: 'FLAC sound', extension: 'flac' },
  'video/mp4': { label: 'MP4 video', extension: 'mp4' },
  'video/webm': { label: 'WebM video', extension: 'webm' },
  'application/octet-stream': { label: 'File', extension: 'bin' },
};

/** "PNG image": what the file is. The host keeps no name for it. */
export function archivedLabel(file: Pick<ArchivedFile, 'type'>): string {
  return TYPES[file.type].label;
}

/** "240 KB · Added 3 Dec": the line under a file in the archive. */
export function archivedMeta(file: ArchivedFile, now = new Date()): string {
  return `${sizeLabel(file.size)} · Added ${runTime(file.addedAt, now)}`;
}

/**
 * The name a file gets when it is opened or put back in a page: names live
 * in the pages, and no page holds this one any more.
 */
export function archivedName(file: Pick<ArchivedFile, 'type'>): string {
  return `Archived file.${TYPES[file.type].extension}`;
}

/** What the editor needs to put the file back in a page. */
export function archivedChoice(file: ArchivedFile): ArchivedFileChoice {
  return {
    src: fileUrl(file.id),
    type: file.type,
    size: file.size,
    name: archivedName(file),
  };
}
