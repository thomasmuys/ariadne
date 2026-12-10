// Blocking links between tasks: a task can block others, and a task with a
// blocker that is not done yet is blocked. The host refuses the same links
// the app greys out, through `blockRules`.

/** Most tasks that can block one task. */
export const MAX_BLOCKERS = 50;

/** What the blocking rules need to know about a task. */
export interface BlockNode {
  id: string;
  key: string;
  /** The ids of the tasks that block it, in key order. */
  blockedBy: readonly string[];
}

/** The blocking rules over one set of tasks, read once for many questions. */
export interface BlockRules {
  /**
   * Why `blockerId` cannot block `blockedId`, or undefined if it can (or
   * does already). A task cannot block itself, nor a task that blocks it,
   * directly or through others, since neither could then ever start.
   */
  problem(blockerId: string, blockedId: string): string | undefined;
}

/**
 * The rules for `tasks`. Each answer walks only the tasks a link reaches, so
 * asking about every task of a project costs about one pass over them.
 */
export function blockRules(tasks: readonly BlockNode[]): BlockRules {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  /** The tasks each task blocks directly. */
  const blocks = new Map<string, string[]>();
  for (const task of tasks) {
    for (const blocker of task.blockedBy) {
      const list = blocks.get(blocker);
      if (list) list.push(task.id);
      else blocks.set(blocker, [task.id]);
    }
  }
  const reached = new Map<string, Set<string>>();
  /** Every task `id` blocks, at any distance. */
  const blockedFrom = (id: string): Set<string> => {
    const known = reached.get(id);
    if (known) return known;
    const seen = new Set<string>();
    const waiting = [...(blocks.get(id) ?? [])];
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
      if (seen.has(next)) continue;
      seen.add(next);
      waiting.push(...(blocks.get(next) ?? []));
    }
    reached.set(id, seen);
    return seen;
  };
  return {
    problem(blockerId, blockedId) {
      const blocker = byId.get(blockerId);
      const blocked = byId.get(blockedId);
      if (!blocker || !blocked) return 'Task not found';
      if (blockerId === blockedId) return 'A task cannot block itself.';
      if (blocked.blockedBy.includes(blockerId)) return undefined;
      if (blocked.blockedBy.length >= MAX_BLOCKERS) {
        return `${blocked.key} has ${MAX_BLOCKERS} blockers already.`;
      }
      if (blockedFrom(blockedId).has(blockerId)) {
        return `${blocked.key} blocks ${blocker.key} already.`;
      }
      return undefined;
    },
  };
}

/** Why `blockerId` cannot block `blockedId`, or undefined; see `BlockRules`. */
export function blockProblem(
  tasks: readonly BlockNode[],
  blockerId: string,
  blockedId: string,
): string | undefined {
  return blockRules(tasks).problem(blockerId, blockedId);
}

/** The tasks blocking `task` that are not done yet, in the order given. */
export function openBlockers<T extends { id: string; status: string }>(
  tasks: readonly T[],
  task: Pick<BlockNode, 'blockedBy'>,
): T[] {
  if (task.blockedBy.length === 0) return [];
  const ids = new Set(task.blockedBy);
  return tasks.filter((t) => ids.has(t.id) && t.status !== 'done');
}

/** The tasks that `id` blocks, in the order given. */
export function blockedTasks<T extends Pick<BlockNode, 'blockedBy'>>(
  tasks: readonly T[],
  id: string,
): T[] {
  return tasks.filter((task) => task.blockedBy.includes(id));
}
