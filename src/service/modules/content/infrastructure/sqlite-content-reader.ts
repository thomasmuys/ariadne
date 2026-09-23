import type { SqliteReadSession } from '../../../infrastructure/sqlite-store.ts';
import type { ContentReader } from '../application/content-reader.ts';
import { decodeContentRecord } from '../domain/content.ts';
import { parseItemId, type ItemId } from '../domain/identity.ts';
/** Bound to a store read/transaction session; owns no independent connection. */
export class SqliteContentReader implements ContentReader {
  private readonly session: SqliteReadSession;
  constructor(session: SqliteReadSession) {
    this.session = session;
  }
  find(id: ItemId) {
    const row = this.session.get(
      `SELECT id, title, created_at, updated_at,
      type, payload_version, payload_json FROM content_items WHERE id = ?`,
      [parseItemId(id)],
    );
    if (row === undefined) return undefined;
    if (
      typeof row !== 'object' ||
      row === null ||
      !('id' in row) ||
      typeof row.id !== 'string' ||
      !('title' in row) ||
      typeof row.title !== 'string' ||
      !('created_at' in row) ||
      typeof row.created_at !== 'string' ||
      !('updated_at' in row) ||
      typeof row.updated_at !== 'string' ||
      !('type' in row) ||
      typeof row.type !== 'string' ||
      !('payload_version' in row) ||
      typeof row.payload_version !== 'number' ||
      !('payload_json' in row) ||
      typeof row.payload_json !== 'string'
    )
      throw new Error('Invalid stored content envelope');
    return decodeContentRecord({
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      type: row.type,
      payloadVersion: row.payload_version,
      payloadJson: row.payload_json,
    });
  }
}
