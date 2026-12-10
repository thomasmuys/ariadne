import { blockRules, MAX_BLOCKERS, type BlockNode } from '@ariadne/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import { taskBlocks, tasks } from '../../db/schema.ts';
import { TaskError, type Tx } from './rows.ts';

/** The ids of the tasks blocking each task (all, or just `ids`), in key order. */
export function blockersOf(
  tx: Tx,
  ids?: readonly string[],
): Map<string, string[]> {
  const query = tx
    .select({
      blockedId: taskBlocks.blockedId,
      blockerId: taskBlocks.blockerId,
      number: tasks.number,
    })
    .from(taskBlocks)
    .innerJoin(tasks, eq(tasks.id, taskBlocks.blockerId));
  const rows = (
    ids ? query.where(inArray(taskBlocks.blockedId, [...ids])) : query
  )
    .all()
    .sort((a, b) => a.number - b.number);
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const list = map.get(row.blockedId);
    if (list) list.push(row.blockerId);
    else map.set(row.blockedId, [row.blockerId]);
  }
  return map;
}

/** Every task as the blocking rules see it. */
function blockNodes(tx: Tx): BlockNode[] {
  const blockers = blockersOf(tx);
  return tx
    .select({ id: tasks.id, number: tasks.number })
    .from(tasks)
    .all()
    .map(({ id, number }) => ({
      id,
      key: `T-${number}`,
      blockedBy: blockers.get(id) ?? [],
    }));
}

/** One blocking link. */
interface Link {
  blockerId: string;
  blockedId: string;
}

/**
 * Adds or takes off links, all removals first, so a link that swaps sides
 * is checked against what stays. `nodes` is read once and kept in step.
 * Returns whether anything changed; a refused link throws.
 */
function writeLinks(
  tx: Tx,
  { remove, add }: { remove: readonly Link[]; add: readonly Link[] },
): boolean {
  let changed = false;
  for (const { blockerId, blockedId } of remove) {
    const removed = tx
      .delete(taskBlocks)
      .where(
        and(
          eq(taskBlocks.blockedId, blockedId),
          eq(taskBlocks.blockerId, blockerId),
        ),
      )
      .returning({ id: taskBlocks.blockerId })
      .all();
    if (removed.length > 0) changed = true;
  }
  if (add.length === 0) return changed;
  const nodes = new Map(blockNodes(tx).map((node) => [node.id, node]));
  for (const link of add) {
    const problem = blockRules([...nodes.values()]).problem(
      link.blockerId,
      link.blockedId,
    );
    if (problem) throw new TaskError(problem);
    const blocked = nodes.get(link.blockedId);
    if (!blocked || blocked.blockedBy.includes(link.blockerId)) continue;
    tx.insert(taskBlocks).values(link).run();
    nodes.set(blocked.id, {
      ...blocked,
      blockedBy: [...blocked.blockedBy, link.blockerId],
    });
    changed = true;
  }
  return changed;
}

/**
 * Makes `blockerId` block `blockedId`, or stops it. Returns whether that
 * changed anything.
 */
export function setBlock(tx: Tx, link: Link, blocks: boolean): boolean {
  return writeLinks(
    tx,
    blocks ? { remove: [], add: [link] } : { remove: [link], add: [] },
  );
}

/** The links on one side of task `id` now, and those `wanted` there. */
function sideChange(
  tx: Tx,
  id: string,
  side: 'blockedBy' | 'blocks',
  wanted: readonly string[],
): { remove: Link[]; add: Link[] } {
  const unique = [...new Set(wanted)];
  if (unique.length > MAX_BLOCKERS) {
    throw new TaskError(`Give at most ${MAX_BLOCKERS} tasks.`);
  }
  const link = (other: string): Link =>
    side === 'blockedBy'
      ? { blockerId: other, blockedId: id }
      : { blockerId: id, blockedId: other };
  const had = (
    side === 'blockedBy'
      ? tx
          .select({ other: taskBlocks.blockerId })
          .from(taskBlocks)
          .where(eq(taskBlocks.blockedId, id))
      : tx
          .select({ other: taskBlocks.blockedId })
          .from(taskBlocks)
          .where(eq(taskBlocks.blockerId, id))
  )
    .all()
    .map((row) => row.other);
  return {
    remove: had.filter((other) => !unique.includes(other)).map(link),
    add: unique.filter((other) => !had.includes(other)).map(link),
  };
}

/**
 * Replaces task `id`'s blockers, the tasks it blocks, or both, where given.
 * Every removal on both sides goes before any addition, so one call can
 * turn a link round. Returns whether anything changed.
 */
export function replaceLinks(
  tx: Tx,
  id: string,
  {
    blockedBy,
    blocks,
  }: {
    blockedBy?: readonly string[] | undefined;
    blocks?: readonly string[] | undefined;
  },
): boolean {
  const changes = [
    ...(blockedBy === undefined
      ? []
      : [sideChange(tx, id, 'blockedBy', blockedBy)]),
    ...(blocks === undefined ? [] : [sideChange(tx, id, 'blocks', blocks)]),
  ];
  if (changes.length === 0) return false;
  return writeLinks(tx, {
    remove: changes.flatMap((change) => change.remove),
    add: changes.flatMap((change) => change.add),
  });
}
