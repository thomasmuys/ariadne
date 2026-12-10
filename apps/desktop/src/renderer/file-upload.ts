import {
  FILE_PART_BYTES,
  fileUrl,
  MAX_UPLOAD_BYTES,
  sizeLabel,
} from '@ariadne/contracts';
import { toBase64, type UploadedFile } from '@ariadne/editor';
import type { AriadneBridge } from '../ipc.ts';

/**
 * Stores a file of any type for a page, in parts that each fit one message
 * to the host, and says what the host made of it. Only one part is read
 * into memory at a time.
 */
export async function uploadFile(
  api: Pick<AriadneBridge, 'call'>,
  file: Blob,
): Promise<UploadedFile> {
  if (file.size === 0) throw new Error('This file is empty.');
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      `Files up to ${sizeLabel(MAX_UPLOAD_BYTES)} fit in a page, and this one is ${sizeLabel(file.size)}.`,
    );
  }
  const { upload } = await api.call('files.begin', { size: file.size });
  try {
    for (let offset = 0; offset < file.size; offset += FILE_PART_BYTES) {
      const part = file.slice(offset, offset + FILE_PART_BYTES);
      const data = toBase64(new Uint8Array(await part.arrayBuffer()));
      await api.call('files.append', { upload, offset, data });
    }
  } catch (error) {
    // The file moved, or the host refused a part: free the parts it holds.
    await api.call('files.cancel', { upload }).catch(() => null);
    throw error;
  }
  const stored = await api.call('files.finish', { upload });
  return { src: fileUrl(stored.id), type: stored.type, size: stored.size };
}
