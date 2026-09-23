import type {
  SqliteReadSession,
  SqliteStore,
  SqliteWriteSession,
} from '../../../infrastructure/sqlite-store.ts';
import {
  objectKeyForDigest,
  parseResourceId,
  parseSha256Digest,
  parseStageId,
} from '../domain/identity.ts';
import type { ResourceId, Sha256Digest, StageId } from '../domain/identity.ts';
import {
  parseByteLength,
  parseMediaType,
  parseOriginalName,
  parseResourceSnapshot,
} from '../domain/resource.ts';
import type { ResourceSnapshot } from '../domain/resource.ts';
import type {
  ResourceImported,
  ResourceNotification,
  ResourceRead,
} from '../application/resource-contract.ts';
import type {
  NewResourceImportIntent,
  ResourceImportIntent,
  ResourcePersistence,
  ResourceReceipt,
  ResourceTransaction,
} from '../application/resource-ports.ts';

function rowObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Invalid stored resource row');
  return value as Record<string, unknown>;
}

function requiredString(value: unknown): string {
  if (typeof value !== 'string')
    throw new Error('Invalid stored resource string');
  return value;
}

function snapshot(value: unknown): ResourceSnapshot {
  const row = rowObject(value);
  const sha256 = parseSha256Digest(row.hash);
  return parseResourceSnapshot({
    id: row.id,
    objectKey: objectKeyForDigest(sha256),
    sha256,
    byteLength: row.byte_length,
    originalName: row.original_name,
    mediaType: row.media_type,
    revision: row.current_revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function read(session: SqliteReadSession, id: ResourceId): ResourceRead {
  const row = session.get(
    `SELECT id, original_name, media_type, hash, byte_length,
      created_at, updated_at, current_revision FROM resources WHERE id = ?`,
    [id],
  );
  if (row === undefined) return { status: 'missing' };
  try {
    return { status: 'ready', resource: snapshot(row) };
  } catch {
    return {
      status: 'unsupported',
      reason: 'Resource metadata is unsupported',
    };
  }
}

class Transaction implements ResourceTransaction {
  private readonly session: SqliteWriteSession;

  constructor(session: SqliteWriteSession) {
    this.session = session;
  }

  receipt(actor: string, idempotencyKey: string): ResourceReceipt | undefined {
    const row = this.session.get(
      `SELECT fingerprint, result_json FROM resource_receipts
       WHERE actor = ? AND idempotency_key = ?`,
      [actor, idempotencyKey],
    );
    if (row === undefined) return undefined;
    const fields = rowObject(row);
    const result: unknown = JSON.parse(requiredString(fields.result_json));
    const saved = rowObject(result);
    if (
      saved.status !== 'imported' ||
      !Number.isSafeInteger(saved.sequence) ||
      typeof saved.sequence !== 'number' ||
      saved.sequence < 1
    )
      throw new Error('Invalid resource receipt');
    return {
      fingerprint: requiredString(fields.fingerprint),
      result: {
        status: 'imported',
        resource: parseResourceSnapshot(saved.resource),
        sequence: saved.sequence,
      },
    };
  }

  intent(
    actor: string,
    idempotencyKey: string,
  ): ResourceImportIntent | undefined {
    const row = this.session.get(
      `SELECT actor, idempotency_key, fingerprint, resource_id, stage_id,
        hash, byte_length, original_name, media_type, created_at,
        actor_identity, authorship_kind, external_session_id
       FROM resource_import_intents WHERE actor = ? AND idempotency_key = ?`,
      [actor, idempotencyKey],
    );
    if (row === undefined) return undefined;
    const fields = rowObject(row);
    const hash = fields.hash;
    const length = fields.byte_length;
    if ((hash === null) !== (length === null))
      throw new Error('Invalid resource import intent');
    return {
      actor: requiredString(fields.actor),
      authorship: {
        kind: requiredString(
          fields.authorship_kind,
        ) as ResourceImportIntent['authorship']['kind'],
        identity:
          fields.actor_identity === null
            ? requiredString(fields.actor)
            : requiredString(fields.actor_identity),
        externalSessionId:
          fields.external_session_id === null
            ? null
            : requiredString(fields.external_session_id),
      },
      idempotencyKey: requiredString(fields.idempotency_key),
      fingerprint: requiredString(fields.fingerprint),
      id: parseResourceId(fields.resource_id),
      stageId: parseStageId(fields.stage_id),
      sha256: hash === null ? null : parseSha256Digest(hash),
      byteLength: length === null ? null : parseByteLength(length),
      originalName: parseOriginalName(fields.original_name),
      mediaType: parseMediaType(fields.media_type),
      createdAt: requiredString(fields.created_at),
    };
  }

  createIntent(intent: NewResourceImportIntent): void {
    this.session.run(
      `INSERT INTO resource_import_intents
       (actor, idempotency_key, fingerprint, resource_id, stage_id, hash,
        byte_length, original_name, media_type, created_at,
        actor_identity, authorship_kind, external_session_id)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
      [
        intent.actor,
        intent.idempotencyKey,
        intent.fingerprint,
        intent.id,
        intent.stageId,
        intent.originalName,
        intent.mediaType,
        intent.createdAt,
        intent.authorship.identity,
        intent.authorship.kind,
        intent.authorship.externalSessionId,
      ],
    );
  }

  renewStage(actor: string, idempotencyKey: string, stageId: StageId): void {
    const result = this.session.run(
      `UPDATE resource_import_intents SET stage_id = ?
       WHERE actor = ? AND idempotency_key = ? AND hash IS NULL`,
      [stageId, actor, idempotencyKey],
    );
    if (result.changes !== 1)
      throw new Error('Resource intent cannot renew a bound stage');
  }

  bindObject(
    actor: string,
    idempotencyKey: string,
    stageId: StageId,
    sha256: Sha256Digest,
    byteLength: number,
  ): void {
    const result = this.session.run(
      `UPDATE resource_import_intents SET hash = ?, byte_length = ?
       WHERE actor = ? AND idempotency_key = ? AND stage_id = ? AND hash IS NULL`,
      [sha256, byteLength, actor, idempotencyKey, stageId],
    );
    if (result.changes !== 1)
      throw new Error('Resource intent changed before object binding');
  }

  finish(
    actor: string,
    idempotencyKey: string,
    changeSetId: string,
    now: string,
  ): ResourceImported {
    const intent = this.intent(actor, idempotencyKey);
    if (!intent || intent.sha256 === null || intent.byteLength === null)
      throw new Error('Resource intent is not ready');
    const acceptedAt = now < intent.createdAt ? intent.createdAt : now;
    const existing = this.session.get(
      'SELECT byte_length FROM resource_objects WHERE hash = ?',
      [intent.sha256],
    );
    if (existing === undefined)
      this.session.run(
        'INSERT INTO resource_objects (hash, byte_length, created_at) VALUES (?, ?, ?)',
        [intent.sha256, intent.byteLength, acceptedAt],
      );
    else if (
      parseByteLength(rowObject(existing).byte_length) !== intent.byteLength
    )
      throw new Error('Managed object hash has a conflicting byte length');
    const resource = parseResourceSnapshot({
      id: intent.id,
      objectKey: objectKeyForDigest(intent.sha256),
      sha256: intent.sha256,
      byteLength: intent.byteLength,
      originalName: intent.originalName,
      mediaType: intent.mediaType,
      revision: 1,
      createdAt: intent.createdAt,
      updatedAt: acceptedAt,
    });
    this.session.run(
      `INSERT INTO resources
       (id, original_name, media_type, hash, byte_length, created_at,
        updated_at, current_revision)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        resource.id,
        resource.originalName,
        resource.mediaType,
        resource.sha256,
        resource.byteLength,
        resource.createdAt,
        resource.updatedAt,
      ],
    );
    this.session.run(
      `INSERT INTO resource_change_sets
       (id, resource_id, actor, created_at, base_revision, new_revision, authorship_kind, external_session_id)
       VALUES (?, ?, ?, ?, 0, 1, ?, ?)`,
      [
        changeSetId,
        resource.id,
        intent.authorship.identity,
        acceptedAt,
        intent.authorship.kind,
        intent.authorship.externalSessionId,
      ],
    );
    this.session.run(
      `INSERT INTO resource_revisions
       (resource_id, revision, original_name, media_type, hash, byte_length,
        actor, created_at, change_set_id)
       VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)`,
      [
        resource.id,
        resource.originalName,
        resource.mediaType,
        resource.sha256,
        resource.byteLength,
        intent.authorship.identity,
        acceptedAt,
        changeSetId,
      ],
    );
    const notification = this.session.run(
      `INSERT INTO resource_outbox (resource_id, revision, created_at)
       VALUES (?, 1, ?)`,
      [resource.id, acceptedAt],
    );
    const result: ResourceImported = {
      status: 'imported',
      resource,
      sequence: Number(notification.lastInsertRowid),
    };
    this.session.run(
      `INSERT INTO resource_receipts
       (actor, idempotency_key, fingerprint, result_json)
       VALUES (?, ?, ?, ?)`,
      [actor, idempotencyKey, intent.fingerprint, JSON.stringify(result)],
    );
    const deleted = this.session.run(
      'DELETE FROM resource_import_intents WHERE actor = ? AND idempotency_key = ?',
      [actor, idempotencyKey],
    );
    if (deleted.changes !== 1)
      throw new Error('Resource intent disappeared during acceptance');
    return result;
  }
}

export class SqliteResourceRepository implements ResourcePersistence {
  private readonly store: SqliteStore;

  constructor(store: SqliteStore) {
    this.store = store;
  }

  read(id: ResourceId): ResourceRead {
    return this.store.read((session) => read(session, id));
  }

  notifications(after: number): readonly ResourceNotification[] {
    return this.store.read((session) =>
      session
        .all(
          `SELECT sequence, resource_id, revision FROM resource_outbox
           WHERE sequence > ? ORDER BY sequence LIMIT 1000`,
          [after],
        )
        .map((value) => {
          const row = rowObject(value);
          if (
            typeof row.sequence !== 'number' ||
            !Number.isSafeInteger(row.sequence) ||
            row.sequence < 1 ||
            typeof row.revision !== 'number' ||
            !Number.isSafeInteger(row.revision) ||
            row.revision < 1
          )
            throw new Error('Invalid resource notification');
          return {
            sequence: row.sequence,
            resourceId: parseResourceId(row.resource_id),
            revision: row.revision,
          };
        }),
    );
  }

  write<T>(action: (transaction: ResourceTransaction) => T): T {
    return this.store.transaction((session) =>
      action(new Transaction(session)),
    );
  }
}
