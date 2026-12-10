import { z } from 'zod';
import { ImageType, StoredFileType } from './file-types.ts';

/**
 * Largest image the host stores in one call, in bytes. Its base64 form must
 * fit in one WebSocket message (8 MiB) with room to spare.
 */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_BASE64 = Math.ceil(MAX_FILE_BYTES / 3) * 4;

/**
 * Largest file a page can hold, in bytes. It travels in parts of
 * FILE_PART_BYTES, each one WebSocket message, both ways.
 */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const FILE_PART_BYTES = 4 * 1024 * 1024;
const FILE_PART_BASE64 = Math.ceil(FILE_PART_BYTES / 3) * 4;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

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

/** An upload in progress, from `files.begin` until `files.finish`. */
export const UploadId = z.uuid();
export type UploadId = z.infer<typeof UploadId>;

/** A stored file as the host knows it: the type comes from its bytes. */
export const StoredFile = z.object({
  id: FileId,
  type: StoredFileType,
  size: z.number().int().positive(),
});
export type StoredFile = z.infer<typeof StoredFile>;

const Offset = z.number().int().min(0).max(MAX_UPLOAD_BYTES);

/** A stored file nothing in the workspace refers to any more. */
export const ArchivedFile = StoredFile.extend({
  /** When it was first stored. */
  addedAt: z.string(),
});
export type ArchivedFile = z.infer<typeof ArchivedFile>;

/** Most files one Delete forever takes. */
export const MAX_DELETE_FILES = 500;

export const FileMethods = {
  /** Stores an image. The same bytes stored twice share one id. */
  'files.upload': {
    params: z.object({
      type: ImageType,
      data: z.string().min(1).max(MAX_FILE_BASE64).regex(BASE64),
    }),
    result: z.object({ id: FileId }),
  },
  /**
   * Starts storing a file of `size` bytes, of any type. Its parts follow
   * with `files.append`; the upload ends when the client leaves.
   */
  'files.begin': {
    params: z.object({
      size: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
    }),
    result: z.object({ upload: UploadId }),
  },
  /** Adds the part that starts at `offset`; parts come in order. */
  'files.append': {
    params: z.object({
      upload: UploadId,
      offset: Offset,
      data: z.string().min(1).max(FILE_PART_BASE64).regex(BASE64),
    }),
    result: z.null(),
  },
  /** Stores the uploaded file. The same bytes stored twice share one id. */
  'files.finish': {
    params: z.object({ upload: UploadId }),
    result: StoredFile,
  },
  /** Drops an upload the client gave up on, as when it can't read the file. */
  'files.cancel': {
    params: z.object({ upload: UploadId }),
    result: z.null(),
  },
  /** What a stored file is, without its bytes. */
  'files.info': {
    params: z.object({ id: FileId }),
    result: StoredFile,
  },
  /** Up to `length` bytes of a stored file from `offset`, base64-encoded. */
  'files.read': {
    params: z.object({
      id: FileId,
      offset: Offset,
      length: z.number().int().min(1).max(FILE_PART_BYTES),
    }),
    result: z.object({
      type: StoredFileType,
      size: z.number().int().positive(),
      data: z.string().regex(BASE64),
    }),
  },
  /**
   * The File archive: stored files nothing refers to any more (no page,
   * trashed page, page version, task, conversation, undo record, artifact
   * or link preview), newest first. Files whose bytes were stored again in
   * the last few minutes are left out, since a page may be about to use
   * them.
   */
  'files.archive': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(ArchivedFile),
  },
  /**
   * Deletes archived files for good, bytes and all, then compacts the
   * workspace (`compacted` is false when it could not, as on a full disk).
   * Files in use again, or just stored, are kept and left out of `deleted`.
   * Refused while a backup is taken or a restore prepared.
   */
  'files.deleteForever': {
    params: z.object({ ids: z.array(FileId).min(1).max(MAX_DELETE_FILES) }),
    result: z.object({ deleted: z.array(FileId), compacted: z.boolean() }),
  },
} as const;
