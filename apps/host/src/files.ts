import {
  MAX_FILE_BYTES,
  sniffImageType,
  type ImageType,
  type RpcMethodName,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import type { WorkspaceDb } from './db/index.ts';
import { files } from './db/schema.ts';
import type { HostContext, HostFeature } from './host-feature.ts';
import { RpcError } from './rpc.ts';

/** Stored files: windows upload images, main reads them for `ariadne-file:`. */
export function fileFeature({
  workspace,
}: HostContext): HostFeature<Extract<RpcMethodName, `files.${string}`>> {
  return {
    handlers: {
      'files.upload': ({ type, data }) => ({
        id: workspace.files.put(type, Buffer.from(data, 'base64')),
      }),
      'files.get': ({ id }) => {
        const file = workspace.files.get(id);
        return {
          type: file.type,
          data: Buffer.from(file.data).toString('base64'),
        };
      },
    },
  };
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
