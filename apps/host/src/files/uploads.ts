import type { StoredFile, UploadId } from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import { RpcError } from '../rpc.ts';
import type { FileStore } from './store.ts';

/** Uploads one client may have open at once. */
export const MAX_OPEN_UPLOADS = 4;
/**
 * How long an upload may wait for its next part before it is dropped. A
 * window can close or fail to read its file mid-upload, and every window
 * shares main's one connection, so waiting for the client to leave is not
 * enough.
 */
export const UPLOAD_IDLE_MS = 60_000;

interface Upload {
  size: number;
  received: number;
  parts: Buffer[];
  /** When the last part (or the start) came in. */
  touched: number;
}

/**
 * Files on their way in, part by part, for one client. A file travels in
 * several messages because one WebSocket message is capped; the parts stay
 * in memory until the last one is in, and are dropped with the client.
 */
export class FileUploads {
  #files: FileStore;
  #open = new Map<UploadId, Upload>();
  #now: () => number;

  constructor(files: FileStore, now: () => number = Date.now) {
    this.#files = files;
    this.#now = now;
  }

  begin(size: number): UploadId {
    this.#dropIdle();
    if (this.#open.size >= MAX_OPEN_UPLOADS) {
      throw new RpcError(
        'bad_request',
        'Too many files are uploading at once. Try again in a moment.',
      );
    }
    const id = randomUUID();
    this.#open.set(id, { size, received: 0, parts: [], touched: this.#now() });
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
    upload.touched = this.#now();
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

  /** Drops an upload the client gave up on; nothing if already gone. */
  cancel(id: UploadId): void {
    this.#open.delete(id);
  }

  /** Drops every unfinished upload, as when the client leaves. */
  clear(): void {
    this.#open.clear();
  }

  #dropIdle(): void {
    const now = this.#now();
    for (const [id, upload] of this.#open) {
      if (now - upload.touched > UPLOAD_IDLE_MS) this.#open.delete(id);
    }
  }

  #upload(id: UploadId): Upload {
    this.#dropIdle();
    const upload = this.#open.get(id);
    if (!upload) throw new RpcError('bad_request', 'Upload not found');
    return upload;
  }
}
