import { blockProblem, MAX_BLOCKERS, type BlockNode } from '@ariadne/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import { taskBlocks, tasks } from '../../db/schema.ts';
import { TaskError, type Tx } from './rows.ts';

/** The ids of the tasks blocking each task (all, or just `ids`), by key. */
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

/**
 * Makes `blockerId` block `blockedId`, or stops it. Returns whether that
 * changed anything.
 */
export function setBlock(
  tx: Tx,
  { blockerId, blockedId }: { blockerId: string; blockedId: string },
  blocks: boolean,
): boolean {
  if (!blocks) {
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
    return removed.length > 0;
  }
  const nodes = blockNodes(tx);
  const problem = blockProblem(nodes, blockerId, blockedId);
  if (problem) throw new TaskError(problem);
  const already = nodes
    .find((node) => node.id === blockedId)
    ?.blockedBy.includes(blockerId);
  if (already) return false;
  tx.insert(taskBlocks).values({ blockedId, blockerId }).run();
  return true;
}

/**
 * Gives task `id` exactly the blockers `wanted` (`side: 'blockedBy'`), or
 * makes it block exactly the tasks `wanted` (`side: 'blocks'`). Returns
 * whether anything changed.
 */
function replaceBlocks(
  tx: Tx,
  id: string,
  side: 'blockedBy' | 'blocks',
  wanted: readonly string[],
): boolean {
  const unique = [...new Set(wanted)];
  if (unique.length > MAX_BLOCKERS) {
    throw new TaskError(`Give at most ${MAX_BLOCKERS} tasks.`);
  }
  const link = (other: string) =>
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
  let changed = false;
  // Old links go first, so a new one is checked against what stays.
  for (const other of had) {
    if (!unique.includes(other) && setBlock(tx, link(other), false))
      changed = true;
  }
  for (const other of unique) {
    if (setBlock(tx, link(other), true)) changed = true;
  }
  return changed;
}

/**
 * Replaces task `id`'s blockers, the tasks it blocks, or both, where given.
 * Returns whether anything changed.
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
  const blockers =
    blockedBy !== undefined && replaceBlocks(tx, id, 'blockedBy', blockedBy);
  const blocked =
    blocks !== undefined && replaceBlocks(tx, id, 'blocks', blocks);
  return blockers || blocked;
}
