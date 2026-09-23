import type { SqliteSnapshotSession } from '../../../infrastructure/sqlite-store.ts';
import { parseItemId, type ItemId } from '../../content/index.ts';
import type {
  Relationship,
  RelationshipPage,
  RelationshipReader,
} from '../index.ts';

interface Row {
  left_id: string;
  right_id: string;
}
function row(value: unknown): Row {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('left_id' in value) ||
    typeof value.left_id !== 'string' ||
    !('right_id' in value) ||
    typeof value.right_id !== 'string'
  )
    throw new Error('Invalid stored relationship');
  return { left_id: value.left_id, right_id: value.right_id };
}

interface Direction {
  readonly prefix: string;
  readonly select: string;
  readonly where: string;
  readonly scopedWhere: string;
  readonly orderBy: string;
  readonly other: 'left_id' | 'right_id';
  readonly otherColumn: string;
  readonly kind: 'link' | 'membership';
}

// Each query uses a forward primary key or reverse covering index. LIMIT is
// applied inside each ordered branch, before the bounded in-memory merge.
const directions: readonly Direction[] = [
  {
    prefix: 'link:in:',
    select: 'source_id AS left_id, target_id AS right_id',
    kind: 'link',
    other: 'left_id',
    otherColumn: 'source_id',
    where: 'FROM item_links WHERE target_id = ? AND source_id > ?',
    scopedWhere: `FROM json_each(?) AS allowed CROSS JOIN item_links AS l
      INDEXED BY sqlite_autoindex_item_links_1
      WHERE l.source_id = allowed.value AND l.target_id = ? AND allowed.value > ?`,
    orderBy: 'source_id',
  },
  {
    prefix: 'link:out:',
    select: 'source_id AS left_id, target_id AS right_id',
    kind: 'link',
    other: 'right_id',
    otherColumn: 'target_id',
    where: 'FROM item_links WHERE source_id = ? AND target_id > ?',
    scopedWhere: `FROM json_each(?) AS allowed CROSS JOIN item_links AS l
      INDEXED BY item_links_reverse
      WHERE l.target_id = allowed.value AND l.source_id = ? AND allowed.value > ?`,
    orderBy: 'target_id',
  },
  {
    prefix: 'membership:in:',
    select: 'container_id AS left_id, member_id AS right_id',
    kind: 'membership',
    other: 'left_id',
    otherColumn: 'container_id',
    where: 'FROM item_memberships WHERE member_id = ? AND container_id > ?',
    scopedWhere: `FROM json_each(?) AS allowed CROSS JOIN item_memberships AS m
      INDEXED BY sqlite_autoindex_item_memberships_1
      WHERE m.container_id = allowed.value AND m.member_id = ? AND allowed.value > ?`,
    orderBy: 'container_id',
  },
  {
    prefix: 'membership:out:',
    select: 'container_id AS left_id, member_id AS right_id',
    kind: 'membership',
    other: 'right_id',
    otherColumn: 'member_id',
    where: 'FROM item_memberships WHERE container_id = ? AND member_id > ?',
    scopedWhere: `FROM json_each(?) AS allowed CROSS JOIN item_memberships AS m
      INDEXED BY item_memberships_reverse
      WHERE m.member_id = allowed.value AND m.container_id = ? AND allowed.value > ?`,
    orderBy: 'member_id',
  },
];

/** Index-ordered, finite adjacency pages. Construct inside `readSnapshot`.
 * Restricted calls filter authorized IDs in SQL before LIMIT. */
export class SqliteRelationshipReader implements RelationshipReader {
  private readonly session: SqliteSnapshotSession;
  private readonly authorized: readonly ItemId[] | null;
  private constructor(
    session: SqliteSnapshotSession,
    authorized: readonly ItemId[] | null,
  ) {
    this.session = session;
    this.authorized = authorized;
  }

  static forLocalOwner(
    session: SqliteSnapshotSession,
  ): SqliteRelationshipReader {
    return new SqliteRelationshipReader(session, null);
  }

  static forAuthorizedItems(
    session: SqliteSnapshotSession,
    authorizedIds: readonly ItemId[],
  ): SqliteRelationshipReader {
    if (authorizedIds.length > 2000)
      throw new Error('Too many authorized relationship items');
    return new SqliteRelationshipReader(session, [
      ...new Set(authorizedIds.map(parseItemId)),
    ]);
  }

  canReadItem(itemId: ItemId): boolean {
    parseItemId(itemId);
    if (this.authorized !== null && !this.authorized.includes(itemId))
      return false;
    return (
      this.session.get(
        'SELECT 1 FROM content_items c WHERE c.id = ? AND NOT EXISTS (SELECT 1 FROM container_lifecycle_heads h WHERE h.item_id=c.id AND h.active=0)',
        [itemId],
      ) !== undefined
    );
  }

  adjacent(
    itemId: ItemId,
    after: string | null,
    limit: number,
  ): RelationshipPage {
    parseItemId(itemId);
    if (!Number.isInteger(limit) || limit < 1 || limit > 64)
      throw new Error('Invalid relationship page limit');
    if (!this.canReadItem(itemId) || this.authorized?.length === 0)
      return { entries: [], nextCursor: null };
    const seek = after;
    const afterDirection =
      seek === null
        ? null
        : directions.find(({ prefix }) => seek.startsWith(prefix));
    if (after !== null && !afterDirection)
      throw new Error('Invalid relationship cursor');
    if (seek !== null && afterDirection)
      parseItemId(seek.slice(afterDirection.prefix.length));

    const entries: { cursor: string; relation: Relationship }[] = [];
    for (const direction of directions) {
      if (afterDirection && direction.prefix < afterDirection.prefix) continue;
      if (entries.length >= limit + 1) break;
      const lower =
        afterDirection?.prefix === direction.prefix
          ? (after?.slice(direction.prefix.length) ?? '')
          : '';
      const sql = `SELECT ${direction.select}
        ${this.authorized === null ? direction.where : direction.scopedWhere}
        AND NOT EXISTS (SELECT 1 FROM container_lifecycle_heads hidden WHERE hidden.item_id = ${direction.otherColumn} AND hidden.active = 0)
        ORDER BY ${direction.orderBy} LIMIT ?`;
      const parameters =
        this.authorized === null
          ? [itemId, lower, limit + 1 - entries.length]
          : [
              JSON.stringify(this.authorized),
              itemId,
              lower,
              limit + 1 - entries.length,
            ];
      for (const value of this.session.all(sql, parameters)) {
        const stored = row(value);
        const left = parseItemId(stored.left_id);
        const right = parseItemId(stored.right_id);
        const relation: Relationship =
          direction.kind === 'link'
            ? { kind: 'link', sourceId: left, targetId: right }
            : { kind: 'membership', containerId: left, memberId: right };
        entries.push({
          cursor: direction.prefix + stored[direction.other],
          relation,
        });
      }
    }
    const hasMore = entries.length > limit;
    const page = entries.slice(0, limit);
    return {
      entries: page,
      nextCursor: hasMore ? (page.at(-1)?.cursor ?? null) : null,
    };
  }
}
