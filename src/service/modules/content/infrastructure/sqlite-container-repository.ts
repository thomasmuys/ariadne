import type {
  ContainerLifecycleView,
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
import type { Authorship } from '../../../attribution.ts';
import type { GroupStep } from '../../../../contracts/grouped.ts';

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
    typeof row.current_revision !== 'number' ||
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
    revision: row.current_revision,
    createdAt: decoded.item.createdAt,
  };
}
const select =
  "SELECT c.id, c.title, c.created_at, c.updated_at, c.type, c.payload_version, c.payload_json, h.current_revision FROM content_items c JOIN container_lifecycle_heads h ON h.item_id = c.id WHERE c.type IN ('project', 'collection') AND h.active = 1";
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
  current(id: string) {
    const row = this.session.get(
      "SELECT c.id,c.title,c.created_at,c.updated_at,c.type,c.payload_version,c.payload_json,h.current_revision,h.active FROM content_items c JOIN container_lifecycle_heads h ON h.item_id=c.id WHERE c.id=? AND c.type IN ('project','collection')",
      [id],
    );
    if (row === undefined) return undefined;
    if (
      typeof row !== 'object' ||
      row === null ||
      !('active' in row) ||
      (row.active !== 0 && row.active !== 1)
    )
      throw new Error('Invalid stored container lifecycle');
    return { container: view(row), active: row.active === 1 };
  }
  revision(id: string, revision: number): ContainerLifecycleView | null {
    const current = this.current(id);
    if (!current) return null;
    const value = this.session.get(
      `SELECT l.active,r.title,r.description,r.type,r.created_at
       FROM container_lifecycle_revisions l
       LEFT JOIN container_revisions r ON r.item_id=l.item_id
         AND r.revision=(SELECT MAX(revision) FROM container_revisions
           WHERE item_id=l.item_id AND revision<=l.revision)
       WHERE l.item_id=? AND l.revision=?`,
      [id, revision],
    );
    if (value === undefined) return null;
    if (typeof value !== 'object' || value === null)
      throw new Error('Invalid stored container lifecycle revision');
    const row = value as Record<string, unknown>;
    if (
      (row.active !== 0 && row.active !== 1) ||
      (row.title !== null && typeof row.title !== 'string') ||
      (row.description !== null && typeof row.description !== 'string') ||
      (row.type !== null &&
        row.type !== 'project' &&
        row.type !== 'collection') ||
      (row.created_at !== null && typeof row.created_at !== 'string')
    )
      throw new Error('Invalid stored container lifecycle revision');
    return {
      container: {
        itemId: id,
        type: row.type ?? current.container.type,
        title: row.title ?? current.container.title,
        description: row.description ?? current.container.description,
        revision,
        createdAt: row.created_at ?? current.container.createdAt,
      },
      active: row.active === 1,
    };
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
    authorship: Authorship,
    group?: GroupStep,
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
      'INSERT INTO container_change_sets (id,item_id,actor,occurred_at,authorship_kind,external_session_id,group_id,group_step) VALUES (?,?,?,?,?,?,?,?)',
      [
        changeSetId,
        item.id,
        authorship.identity,
        container.createdAt,
        authorship.kind,
        authorship.externalSessionId,
        group?.id ?? null,
        group?.step ?? null,
      ],
    );
    this.session.run(
      'INSERT INTO container_revisions (item_id,revision,title,description,type,actor,created_at,change_set_id) VALUES (?,1,?,?,?,?,?,?)',
      [
        item.id,
        container.title,
        container.description,
        container.type,
        authorship.identity,
        container.createdAt,
        changeSetId,
      ],
    );
    this.session.run(
      'INSERT INTO container_lifecycle_heads (item_id,current_revision,active) VALUES (?,1,1)',
      [item.id],
    );
    this.session.run(
      'INSERT INTO container_lifecycle_change_sets (id,item_id,actor,occurred_at,base_revision,accepted_revision,active,authorship_kind,external_session_id,group_id,group_step) VALUES (?,?,?,?,0,1,1,?,?,?,?)',
      [
        `initial:${changeSetId}`,
        item.id,
        authorship.identity,
        container.createdAt,
        authorship.kind,
        authorship.externalSessionId,
        group?.id ?? null,
        group?.step ?? null,
      ],
    );
    this.session.run(
      'INSERT INTO container_lifecycle_revisions (item_id,revision,active,change_set_id) VALUES (?,1,1,?)',
      [item.id, `initial:${changeSetId}`],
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
  changeLifecycle(
    container: ContainerView,
    active: boolean,
    actor: string,
    changeSetId: string,
    occurredAt: string,
    key: string,
    fingerprint: string,
    authorship: Authorship,
    group?: GroupStep,
  ): Extract<ContainerWrite, { status: 'saved' }> {
    const changed = this.session.run(
      'UPDATE container_lifecycle_heads SET current_revision=?,active=? WHERE item_id=? AND current_revision=?',
      [
        container.revision,
        Number(active),
        container.itemId,
        container.revision - 1,
      ],
    );
    if (changed.changes !== 1)
      throw new Error('Container revision changed during save');
    this.session.run(
      'INSERT INTO container_lifecycle_change_sets (id,item_id,actor,occurred_at,base_revision,accepted_revision,active,authorship_kind,external_session_id,group_id,group_step) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [
        changeSetId,
        container.itemId,
        authorship.identity,
        occurredAt,
        container.revision - 1,
        container.revision,
        Number(active),
        authorship.kind,
        authorship.externalSessionId,
        group?.id ?? null,
        group?.step ?? null,
      ],
    );
    this.session.run(
      'INSERT INTO container_lifecycle_revisions (item_id,revision,active,change_set_id) VALUES (?,?,?,?)',
      [container.itemId, container.revision, Number(active), changeSetId],
    );
    const notification = this.session.run(
      'INSERT INTO container_outbox (item_id,created_at) VALUES (?,?)',
      [container.itemId, occurredAt],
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
  bind(session: SqliteWriteSession): ContainerTransaction {
    return new Transaction(session);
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
