import type { StoredFile, UploadId } from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import { RpcError } from '../rpc.ts';
import type { FileStore } from './store.ts';

/** Uploads one client may have open at once. */
export const MAX_OPEN_UPLOADS = 4;

interface Upload {
  size: number;
  received: number;
  parts: Buffer[];
}

/**
 * Files on their way in, part by part, for one client. A file travels in
 * several messages because one WebSocket message is capped; the parts stay
 * in memory until the last one is in, and are dropped with the client.
 */
export class FileUploads {
  #files: FileStore;
  #open = new Map<UploadId, Upload>();

  constructor(files: FileStore) {
    this.#files = files;
  }

  begin(size: number): UploadId {
    if (this.#open.size >= MAX_OPEN_UPLOADS) {
      throw new RpcError(
        'bad_request',
        'Too many files are uploading at once. Try again in a moment.',
      );
    }
    const id = randomUUID();
    this.#open.set(id, { size, received: 0, parts: [] });
    return id;
  }

  /** Adds the part at `offset`, which must follow the parts before it. */
  append(id: UploadId, offset: number, part: Buffer): void {
    const upload = this.#upload(id);
    if (offset !== upload.received) {
      this.#open.delete(id);
      throw new RpcError('bad_request', 'A part of the file went missing');
    }
    if (upload.received + part.length > upload.size) {
      this.#open.delete(id);
      throw new RpcError('bad_request', 'The file is larger than announced');
    }
    upload.parts.push(part);
    upload.received += part.length;
  }

  /** Stores the whole file once every byte is in. */
  finish(id: UploadId): StoredFile {
    const upload = this.#upload(id);
    this.#open.delete(id);
    if (upload.received !== upload.size) {
      throw new RpcError('bad_request', 'A part of the file went missing');
    }
    return this.#files.store(Buffer.concat(upload.parts, upload.size));
  }

  /** Drops every unfinished upload, as when the client leaves. */
  clear(): void {
    this.#open.clear();
  }

  #upload(id: UploadId): Upload {
    const upload = this.#open.get(id);
    if (!upload) throw new RpcError('bad_request', 'Upload not found');
    return upload;
  }
}
