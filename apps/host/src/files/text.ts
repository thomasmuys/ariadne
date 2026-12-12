import {
  IMAGE_TYPES,
  MAX_ATTACHMENT_TEXT_CHARS,
  MAX_PDF_BYTES,
  MAX_PICTURE_BYTES,
  MAX_TEXT_FILE_BYTES,
  sizeLabel,
  UNREADABLE_FILE_TEXT,
  type AttachedFileType,
} from '@ariadne/contracts';
import { RpcError } from '../rpc.ts';
import { pdfText } from './pdf-text/pdf-text.ts';
import type { FileStore } from './store.ts';

/**
 * How a file a question carries is read, from the type its bytes have;
 * refused in words for the user when it is too large or can't be read.
 */
export function attachedFileTypeOf(
  files: Pick<FileStore, 'info' | 'read'> | undefined,
  id: string,
  name: string,
): { type: AttachedFileType; size: number } {
  const info = files?.info(id);
  if (!info)
    throw new RpcError(
      'bad_request',
      `${name} is no longer stored. Attach it again.`,
    );
  const tooLarge = (most: number, what: string) =>
    new RpcError(
      'bad_request',
      `${name} is too large: ${what} up to ${sizeLabel(most)} can be attached.`,
    );
  if ((IMAGE_TYPES as readonly string[]).includes(info.type)) {
    if (info.size > MAX_PICTURE_BYTES)
      throw tooLarge(MAX_PICTURE_BYTES, 'pictures');
    return { type: 'picture', size: info.size };
  }
  if (info.type === 'application/pdf') {
    if (info.size > MAX_PDF_BYTES) throw tooLarge(MAX_PDF_BYTES, 'PDFs');
    return { type: 'pdf', size: info.size };
  }
  if (info.type === 'application/octet-stream') {
    if (info.size > MAX_TEXT_FILE_BYTES)
      throw tooLarge(MAX_TEXT_FILE_BYTES, 'text files');
    if (textOf(files?.read(id, 0, info.size).data) !== undefined)
      return { type: 'text', size: info.size };
  }
  throw new RpcError(
    'bad_request',
    `${name} can't be read. ${UNREADABLE_FILE_TEXT}`,
  );
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
/** How much of a file's start is looked at for a zero byte. */
const BINARY_CHECK_BYTES = 8 * 1024;

/** `bytes` as UTF-8 text, or undefined when they are not text. */
function textOf(bytes: Uint8Array | undefined): string | undefined {
  if (!bytes || bytes.subarray(0, BINARY_CHECK_BYTES).includes(0))
    return undefined;
  try {
    return utf8.decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return undefined;
  }
}

/** A file's text for the model, cut to size, or why it has none. */
export type FileText = { text: string; cut: boolean } | { problem: string };

/** Bytes that start like a PDF. */
const isPdf = (bytes: Uint8Array): boolean =>
  Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-';

/**
 * The text of a file's bytes, a PDF's (told by its first bytes) read in a
 * thread of its own, cut to what a model is sent of one file.
 */
export const bytesText = (
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<FileText> => readText(bytes, isPdf(bytes), signal);

export async function readText(
  bytes: Uint8Array,
  pdf: boolean,
  signal: AbortSignal | undefined,
): Promise<FileText> {
  if (pdf) {
    const read = await pdfText(bytes, {
      maxChars: MAX_ATTACHMENT_TEXT_CHARS,
      signal,
    });
    return 'problem' in read ? read : { text: read.text, cut: read.cut };
  }
  const text = textOf(bytes);
  if (text === undefined) return { problem: 'It is not text.' };
  return {
    text: text.slice(0, MAX_ATTACHMENT_TEXT_CHARS),
    cut: text.length > MAX_ATTACHMENT_TEXT_CHARS,
  };
}
