import { MAX_FILE_BYTES, type ImageType } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import type { WorkspaceDb } from './db/index.ts';
import { files } from './db/schema.ts';
import { RpcError } from './rpc.ts';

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

/** Stored files, such as images pasted into pages. */
export class FileStore {
  #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** Stores an image and returns its id. The same bytes keep one id. */
  put(type: ImageType, bytes: Uint8Array): string {
    if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES) {
      throw new RpcError('bad_request', 'File is empty or too large');
    }
    // Trust the bytes, not the label: the type decides how it is served.
    if (sniffImageType(bytes) !== type) {
      throw new RpcError('bad_request', `Not a valid ${type} file`);
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return this.#db.transaction((tx) => {
      const existing = tx
        .select({ id: files.id })
        .from(files)
        .where(eq(files.sha256, sha256))
        .get();
      if (existing) return existing.id;
      const id = randomUUID();
      tx.insert(files)
        .values({
          id,
          type,
          size: bytes.length,
          sha256,
          data: Buffer.from(bytes),
        })
        .run();
      return id;
    });
  }

  get(id: string): { type: ImageType; data: Uint8Array } {
    const row = this.#db
      .select({ type: files.type, data: files.data })
      .from(files)
      .where(eq(files.id, id))
      .get();
    if (!row) throw new RpcError('bad_request', 'File not found');
    return { type: row.type as ImageType, data: new Uint8Array(row.data) };
  }
}
