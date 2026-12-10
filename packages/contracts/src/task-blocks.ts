// Blocking links between tasks: a task can block others, and a task with a
// blocker that is not done yet is blocked. The host refuses the same links
// the app greys out, through `blockProblem`.

/** Most tasks that can block one task. */
export const MAX_BLOCKERS = 50;

/** What the blocking rules need to know about a task. */
export interface BlockNode {
  id: string;
  key: string;
  /** The ids of the tasks that block it. */
  blockedBy: readonly string[];
}

/**
 * Why `blockerId` cannot block `blockedId`, or undefined if it can (or does
 * already). A task cannot block itself, nor a task that blocks it, directly
 * or through others, since neither could then ever start.
 */
export function blockProblem(
  tasks: readonly BlockNode[],
  blockerId: string,
  blockedId: string,
): string | undefined {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const blocker = byId.get(blockerId);
  const blocked = byId.get(blockedId);
  if (!blocker || !blocked) return 'Task not found';
  if (blockerId === blockedId) return 'A task cannot block itself.';
  if (blocked.blockedBy.includes(blockerId)) return undefined;
  if (blocked.blockedBy.length >= MAX_BLOCKERS) {
    return `${blocked.key} has ${MAX_BLOCKERS} blockers already.`;
  }
  // Does `blocked` block `blocker`, at any distance?
  const seen = new Set<string>();
  const waiting = [...blocker.blockedBy];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (id === blockedId)
      return `${blocked.key} blocks ${blocker.key} already.`;
    if (seen.has(id)) continue;
    seen.add(id);
    waiting.push(...(byId.get(id)?.blockedBy ?? []));
  }
  return undefined;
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
