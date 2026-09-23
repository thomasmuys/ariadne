import type {
  ContainerRead,
  ContainerView,
  ContainerWrite,
} from '../../../../contracts/index.ts';
import type {
  SqliteReadSession,
  SqliteWriteSession,
  SqliteStore,
} from '../../../infrastructure/sqlite-store.ts';
import { decodeContentRecord, encodeContentItem } from '../domain/content.ts';
import { parseItemId } from '../domain/identity.ts';
import type {
  ContainerPersistence,
  ContainerTransaction,
} from '../application/container-operations.ts';

function view(value: unknown): ContainerView {
  if (typeof value !== 'object' || value === null)
    throw new Error('Invalid stored container');
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.title !== 'string' ||
    typeof row.created_at !== 'string' ||
    typeof row.updated_at !== 'string' ||
    typeof row.type !== 'string' ||
    typeof row.payload_version !== 'number' ||
    typeof row.payload_json !== 'string'
  )
    throw new Error('Invalid stored container');
  const decoded = decodeContentRecord({
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    type: row.type,
    payloadVersion: row.payload_version,
    payloadJson: row.payload_json,
  });
  if (
    decoded.status !== 'ready' ||
    (decoded.item.type !== 'project' && decoded.item.type !== 'collection')
  )
    throw new Error('Unsupported container record');
  return {
    itemId: decoded.item.id,
    type: decoded.item.type,
    title: decoded.item.title,
    description: decoded.item.payload.description,
    revision: 1,
    createdAt: decoded.item.createdAt,
  };
}
const select =
  "SELECT id, title, created_at, updated_at, type, payload_version, payload_json FROM content_items WHERE type IN ('project', 'collection')";
function read(session: SqliteReadSession, id: string): ContainerRead {
  const row = session.get(`${select} AND id = ?`, [id]);
  return row === undefined
    ? { status: 'missing' }
    : { status: 'ready', container: view(row) };
}
function text(row: unknown, name: string): string {
  if (typeof row !== 'object' || row === null)
    throw new Error('Invalid container receipt');
  const value = (row as Record<string, unknown>)[name];
  if (typeof value !== 'string') throw new Error('Invalid container receipt');
  return value;
}
class Transaction implements ContainerTransaction {
  private readonly session: SqliteWriteSession;
  constructor(session: SqliteWriteSession) {
    this.session = session;
  }
  receipt(actor: string, key: string) {
    const row = this.session.get(
      'SELECT fingerprint, result_json FROM container_receipts WHERE actor = ? AND idempotency_key = ?',
      [actor, key],
    );
    if (row === undefined) return undefined;
    const result: unknown = JSON.parse(text(row, 'result_json'));
    if (
      typeof result !== 'object' ||
      result === null ||
      !('status' in result) ||
      result.status !== 'saved'
    )
      throw new Error('Invalid container receipt');
    return {
      fingerprint: text(row, 'fingerprint'),
      result: result as Extract<ContainerWrite, { status: 'saved' }>,
    };
  }
  create(
    container: ContainerView,
    actor: string,
    changeSetId: string,
    key: string,
    fingerprint: string,
  ): Extract<ContainerWrite, { status: 'saved' }> {
    const item = encodeContentItem({
      id: parseItemId(container.itemId),
      title: container.title,
      type: container.type,
      payloadVersion: 1,
      payload: { description: container.description },
      createdAt: container.createdAt,
      updatedAt: container.createdAt,
    });
    this.session.run(
      'INSERT INTO content_items (id,title,created_at,updated_at,type,payload_version,payload_json) VALUES (?,?,?,?,?,?,?)',
      [
        item.id,
        item.title,
        item.createdAt,
        item.updatedAt,
        item.type,
        item.payloadVersion,
        item.payloadJson,
      ],
    );
    this.session.run(
      'INSERT INTO container_change_sets (id,item_id,actor,occurred_at) VALUES (?,?,?,?)',
      [changeSetId, item.id, actor, container.createdAt],
    );
    this.session.run(
      'INSERT INTO container_revisions (item_id,revision,title,description,type,actor,created_at,change_set_id) VALUES (?,1,?,?,?,?,?,?)',
      [
        item.id,
        container.title,
        container.description,
        container.type,
        actor,
        container.createdAt,
        changeSetId,
      ],
    );
    const notification = this.session.run(
      'INSERT INTO container_outbox (item_id,created_at) VALUES (?,?)',
      [item.id, container.createdAt],
    );
    const result: Extract<ContainerWrite, { status: 'saved' }> = {
      status: 'saved',
      container,
      sequence: Number(notification.lastInsertRowid),
    };
    this.session.run(
      'INSERT INTO container_receipts (actor,idempotency_key,fingerprint,result_json) VALUES (?,?,?,?)',
      [actor, key, fingerprint, JSON.stringify(result)],
    );
    return result;
  }
}
export class SqliteContainerRepository implements ContainerPersistence {
  private readonly store: SqliteStore;
  constructor(store: SqliteStore) {
    this.store = store;
  }
  read(id: string): ContainerRead {
    return this.store.read((session) => read(session, id));
  }
  list(): readonly ContainerView[] {
    return this.store.read((session) =>
      session.all(`${select} ORDER BY title,id`).map(view),
    );
  }
  write<T>(action: (transaction: ContainerTransaction) => T): T {
    return this.store.transaction((session) =>
      action(new Transaction(session)),
    );
  }
}
