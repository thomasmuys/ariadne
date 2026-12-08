import type {
  MembershipEntry,
  MembershipView,
  MembershipWrite,
} from '../../../../contracts/index.ts';
import type {
  SqliteReadSession,
  SqliteWriteSession,
  SqliteStore,
} from '../../../infrastructure/sqlite-store.ts';
import type {
  MembershipPersistence,
  MembershipTransaction,
} from '../application/membership-operations.ts';
import { SqliteRelationshipWriter } from './sqlite-relationship-writer.ts';
import { parseItemId } from '../../content/index.ts';
import type { Authorship } from '../../../attribution.ts';
import type { GroupStep } from '../../../../contracts/grouped.ts';

function rowObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null)
    throw new Error('Invalid stored membership');
  return value as Record<string, unknown>;
}
function current(
  session: SqliteReadSession,
  containerId: string,
  memberId: string,
): MembershipView {
  const visible = session.get(
    'SELECT 1 AS yes FROM container_lifecycle_heads h WHERE h.item_id=? AND h.active=1',
    [containerId],
  );
  if (visible === undefined)
    return { containerId, memberId, revision: 0, attached: false };
  const value = session.get(
    'SELECT current_revision, attached FROM membership_heads WHERE container_id = ? AND member_id = ?',
    [containerId, memberId],
  );
  if (value === undefined)
    return { containerId, memberId, revision: 0, attached: false };
  const row = rowObject(value);
  if (
    typeof row.current_revision !== 'number' ||
    (row.attached !== 0 && row.attached !== 1)
  )
    throw new Error('Invalid stored membership');
  return {
    containerId,
    memberId,
    revision: row.current_revision,
    attached: row.attached === 1,
  };
}
function receiptText(row: Record<string, unknown>, key: string): string {
  if (typeof row[key] !== 'string')
    throw new Error('Invalid membership receipt');
  return row[key];
}
class Transaction implements MembershipTransaction {
  private readonly session: SqliteWriteSession;
  constructor(session: SqliteWriteSession) {
    this.session = session;
  }
  receipt(actor: string, key: string) {
    const value = this.session.get(
      'SELECT fingerprint, result_json FROM membership_receipts WHERE actor = ? AND idempotency_key = ?',
      [actor, key],
    );
    if (value === undefined) return undefined;
    const row = rowObject(value);
    const result: unknown = JSON.parse(receiptText(row, 'result_json'));
    if (
      typeof result !== 'object' ||
      result === null ||
      !('status' in result) ||
      result.status !== 'saved'
    )
      throw new Error('Invalid membership receipt');
    return {
      fingerprint: receiptText(row, 'fingerprint'),
      result: result as Extract<MembershipWrite, { status: 'saved' }>,
    };
  }
  current(containerId: string, memberId: string): MembershipView {
    return current(this.session, containerId, memberId);
  }
  revision(
    containerId: string,
    memberId: string,
    revision: number,
  ): MembershipView | null {
    if (revision === 0)
      return { containerId, memberId, revision: 0, attached: false };
    const value = this.session.get(
      'SELECT attached FROM membership_change_sets WHERE container_id=? AND member_id=? AND accepted_revision=?',
      [containerId, memberId, revision],
    );
    if (value === undefined) return null;
    const row = rowObject(value);
    if (row.attached !== 0 && row.attached !== 1)
      throw new Error('Invalid stored membership revision');
    return {
      containerId,
      memberId,
      revision,
      attached: row.attached === 1,
    };
  }
  endpointsExist(containerId: string, memberId: string): boolean {
    const value = this.session.get(
      "SELECT 1 AS yes FROM content_items c JOIN container_lifecycle_heads h ON h.item_id=c.id, content_items m WHERE c.id = ? AND c.type IN ('project','collection') AND h.active=1 AND m.id = ? AND NOT EXISTS (SELECT 1 FROM container_lifecycle_heads mh WHERE mh.item_id=m.id AND mh.active=0)",
      [containerId, memberId],
    );
    return value !== undefined;
  }
  commit(
    membership: MembershipView,
    actor: string,
    changeSetId: string,
    occurredAt: string,
    key: string,
    fingerprint: string,
    authorship: Authorship,
    group?: GroupStep,
  ): Extract<MembershipWrite, { status: 'saved' }> {
    const { containerId, memberId, revision, attached } = membership;
    const writer = new SqliteRelationshipWriter(this.session);
    if (attached)
      writer.addMembership(parseItemId(containerId), parseItemId(memberId));
    else if (
      !writer.removeMembership(parseItemId(containerId), parseItemId(memberId))
    )
      throw new Error('Membership removal lost its target');
    if (revision === 1)
      this.session.run(
        'INSERT INTO membership_heads (container_id,member_id,current_revision,attached) VALUES (?,?,?,?)',
        [containerId, memberId, revision, Number(attached)],
      );
    else {
      const changed = this.session.run(
        'UPDATE membership_heads SET current_revision = ?, attached = ? WHERE container_id = ? AND member_id = ? AND current_revision = ?',
        [revision, Number(attached), containerId, memberId, revision - 1],
      );
      if (changed.changes !== 1)
        throw new Error('Membership revision changed during save');
    }
    this.session.run(
      'INSERT INTO membership_change_sets (id,container_id,member_id,actor,occurred_at,base_revision,accepted_revision,attached,authorship_kind,external_session_id,group_id,group_step) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      [
        changeSetId,
        containerId,
        memberId,
        authorship.identity,
        occurredAt,
        revision - 1,
        revision,
        Number(attached),
        authorship.kind,
        authorship.externalSessionId,
        group?.id ?? null,
        group?.step ?? null,
      ],
    );
    const notification = this.session.run(
      'INSERT INTO membership_outbox (container_id,member_id,revision,attached,created_at) VALUES (?,?,?,?,?)',
      [containerId, memberId, revision, Number(attached), occurredAt],
    );
    const result: Extract<MembershipWrite, { status: 'saved' }> = {
      status: 'saved',
      membership,
      sequence: Number(notification.lastInsertRowid),
    };
    this.session.run(
      'INSERT INTO membership_receipts (actor,idempotency_key,fingerprint,result_json) VALUES (?,?,?,?)',
      [actor, key, fingerprint, JSON.stringify(result)],
    );
    return result;
  }
}
export class SqliteMembershipRepository implements MembershipPersistence {
  private readonly store: SqliteStore;
  constructor(store: SqliteStore) {
    this.store = store;
  }
  bind(session: SqliteWriteSession): MembershipTransaction {
    return new Transaction(session);
  }
  read(containerId: string, memberId: string): MembershipView {
    return this.store.read((session) =>
      current(session, containerId, memberId),
    );
  }
  list(containerId: string): readonly MembershipEntry[] {
    return this.store.read((session) =>
      session
        .all(
          'SELECT h.container_id,h.member_id,h.current_revision,h.attached,c.title,c.type FROM membership_heads h JOIN content_items c ON c.id = h.member_id JOIN container_lifecycle_heads ch ON ch.item_id=h.container_id WHERE h.container_id = ? AND h.attached = 1 AND ch.active=1 AND NOT EXISTS (SELECT 1 FROM container_lifecycle_heads mh WHERE mh.item_id=c.id AND mh.active=0) ORDER BY c.title,c.id',
          [containerId],
        )
        .map((value) => {
          const row = rowObject(value);
          if (
            typeof row.container_id !== 'string' ||
            typeof row.member_id !== 'string' ||
            typeof row.current_revision !== 'number' ||
            row.attached !== 1 ||
            typeof row.title !== 'string' ||
            typeof row.type !== 'string'
          )
            throw new Error('Invalid stored membership');
          return {
            membership: {
              containerId: row.container_id,
              memberId: row.member_id,
              revision: row.current_revision,
              attached: true,
            },
            title: row.title,
            type: row.type,
          };
        }),
    );
  }
  write<T>(action: (transaction: MembershipTransaction) => T): T {
    return this.store.transaction((session) =>
      action(new Transaction(session)),
    );
  }
}
