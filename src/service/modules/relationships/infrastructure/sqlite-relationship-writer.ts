import type { SqliteWriteSession } from '../../../infrastructure/sqlite-store.ts';
import { parseItemId, type ItemId } from '../../content/index.ts';

/** Relationship-owned writes, bound to a caller's shared transaction. Only an
 * authorized application operation may construct this adapter and commit it. */
export class SqliteRelationshipWriter {
  private readonly session: SqliteWriteSession;
  constructor(session: SqliteWriteSession) {
    this.session = session;
  }

  addLink(sourceId: ItemId, targetId: ItemId): void {
    this.session.run(
      'INSERT INTO item_links (source_id, target_id) VALUES (?, ?)',
      [parseItemId(sourceId), parseItemId(targetId)],
    );
  }

  removeLink(sourceId: ItemId, targetId: ItemId): boolean {
    return (
      this.session.run(
        'DELETE FROM item_links WHERE source_id = ? AND target_id = ?',
        [parseItemId(sourceId), parseItemId(targetId)],
      ).changes === 1
    );
  }

  addMembership(containerId: ItemId, memberId: ItemId): void {
    this.session.run(
      'INSERT INTO item_memberships (container_id, member_id) VALUES (?, ?)',
      [parseItemId(containerId), parseItemId(memberId)],
    );
  }

  removeMembership(containerId: ItemId, memberId: ItemId): boolean {
    return (
      this.session.run(
        'DELETE FROM item_memberships WHERE container_id = ? AND member_id = ?',
        [parseItemId(containerId), parseItemId(memberId)],
      ).changes === 1
    );
  }
}
