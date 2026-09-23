import { parseItemId, type ItemId } from '../../content/index.ts';
import type { Relationship } from '../domain/relationship.ts';

export interface RelationshipPage {
  readonly entries: readonly {
    readonly cursor: string;
    readonly relation: Relationship;
  }[];
  readonly nextCursor: string | null;
}

/** A session-bound read over one stable snapshot. `adjacent` MUST filter both
 * endpoints by authorization before ordering, limiting or returning rows. */
export interface RelationshipReader {
  canReadItem(itemId: ItemId): boolean;
  adjacent(
    itemId: ItemId,
    after: string | null,
    limit: number,
  ): RelationshipPage;
}

export interface NeighborhoodLimits {
  readonly maxDepth: number;
  readonly maxItems: number;
  readonly maxRelationships: number;
}

export type Neighborhood =
  | { readonly status: 'unavailable' }
  | { readonly status: 'scan_limit' }
  | {
      readonly status: 'ready';
      readonly itemIds: readonly ItemId[];
      readonly relationships: readonly Relationship[];
      readonly truncated: boolean;
    };

function other(relation: Relationship, current: ItemId): ItemId {
  if (relation.kind === 'link') {
    if (relation.sourceId === current) return relation.targetId;
    if (relation.targetId === current) return relation.sourceId;
  } else {
    if (relation.containerId === current) return relation.memberId;
    if (relation.memberId === current) return relation.containerId;
  }
  throw new Error('Relationship reader returned a nonadjacent item');
}

/** Breadth-first, deterministic and cycle safe over authorized adjacency. */
export function readNeighborhood(
  reader: RelationshipReader,
  root: ItemId,
  limits: NeighborhoodLimits,
): Neighborhood {
  parseItemId(root);
  if (
    !Number.isInteger(limits.maxDepth) ||
    limits.maxDepth < 0 ||
    limits.maxDepth > 8 ||
    !Number.isInteger(limits.maxItems) ||
    limits.maxItems < 1 ||
    limits.maxItems > 200 ||
    !Number.isInteger(limits.maxRelationships) ||
    limits.maxRelationships < 1 ||
    limits.maxRelationships > 500
  )
    throw new Error('Invalid neighborhood limits');
  if (!reader.canReadItem(root)) return { status: 'unavailable' };

  const itemIds: ItemId[] = [root];
  const seen = new Set<ItemId>(itemIds);
  const relationships: Relationship[] = [];
  const seenRelations = new Set<string>();
  const queue: { id: ItemId; depth: number }[] = [{ id: root, depth: 0 }];
  let pagesRead = 0;
  for (let position = 0; position < queue.length; position += 1) {
    const current = queue[position];
    if (!current) throw new Error('Invalid neighborhood queue');
    let cursor: string | null = null;
    let pagesForCurrent = 0;
    do {
      // A dense or mostly hidden adjacency must not scan without a ceiling.
      // Return no partial IDs/counts when completeness cannot be established.
      if (pagesForCurrent >= 32 || pagesRead >= limits.maxItems + 32)
        return { status: 'scan_limit' };
      const page = reader.adjacent(current.id, cursor, 64);
      pagesRead += 1;
      pagesForCurrent += 1;
      if (
        page.entries.length > 64 ||
        (page.nextCursor !== null &&
          page.nextCursor !== page.entries.at(-1)?.cursor) ||
        page.entries.some((entry, index) =>
          index === 0
            ? cursor !== null && entry.cursor <= cursor
            : entry.cursor <= (page.entries[index - 1]?.cursor ?? ''),
        )
      )
        throw new Error('Invalid relationship page order');
      for (const entry of page.entries) {
        const neighbor = other(entry.relation, current.id);
        if (!reader.canReadItem(neighbor))
          throw new Error('Relationship reader returned an unauthorized item');
        const key =
          entry.relation.kind === 'link'
            ? `link:${entry.relation.sourceId}:${entry.relation.targetId}`
            : `membership:${entry.relation.containerId}:${entry.relation.memberId}`;
        if (seenRelations.has(key)) continue;
        if (current.depth >= limits.maxDepth && !seen.has(neighbor)) {
          return { status: 'ready', itemIds, relationships, truncated: true };
        }
        if (!seen.has(neighbor) && itemIds.length >= limits.maxItems) {
          return { status: 'ready', itemIds, relationships, truncated: true };
        }
        if (relationships.length >= limits.maxRelationships) {
          return { status: 'ready', itemIds, relationships, truncated: true };
        }
        seenRelations.add(key);
        relationships.push(entry.relation);
        if (!seen.has(neighbor)) {
          seen.add(neighbor);
          itemIds.push(neighbor);
          queue.push({ id: neighbor, depth: current.depth + 1 });
        }
      }
      cursor = page.nextCursor;
    } while (cursor !== null);
  }
  return { status: 'ready', itemIds, relationships, truncated: false };
}
