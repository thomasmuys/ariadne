import type { TaskActivityEntry, Task } from '@ariadne/contracts';

/** A task's entries as loaded, newest first, and whether older ones remain. */
export interface LoadedEntries {
  entries: TaskActivityEntry[];
  more: boolean;
}

/**
 * The entries shown once the latest page arrives: that page, then the older
 * entries already loaded below it. An entry the page holds wins, since an
 * action may have joined more changes to it, and one missing from the
 * page's span was taken back.
 */
export function withLatest(
  shown: LoadedEntries,
  page: LoadedEntries,
): LoadedEntries {
  const oldest = page.entries.at(-1);
  if (!page.more || !oldest) return page;
  const below = shown.entries.filter((entry) => entry.id < oldest.id);
  return below.length === 0
    ? page
    : { entries: [...page.entries, ...below], more: shown.more };
}

/**
 * The entries shown once a write answers with `entry`: it takes the place
 * of the one shown, or goes first when new.
 */
export function withEntry(
  shown: readonly TaskActivityEntry[],
  entry: TaskActivityEntry,
): TaskActivityEntry[] {
  const at = shown.findIndex((other) => other.id === entry.id);
  return at === -1 ? [entry, ...shown] : shown.with(at, entry);
}

/** What a `tasks.changed` event says, as far as one task's activity goes. */
interface TaskChanges {
  rows?: { changed: readonly Task[]; removed: readonly string[] } | undefined;
  trash: boolean;
}

/**
 * Whether a task change may have added to task `id`'s activity: it names
 * the task, a task linked to it, or every task (no rows); or it touched the
 * trash. Returns the linked tasks as the change leaves them, too.
 */
export function touches(
  change: TaskChanges,
  id: string,
  linked: ReadonlySet<string>,
): { reload: boolean; linked: Set<string> } {
  const { rows } = change;
  const now = new Set(linked);
  if (!rows) return { reload: true, linked: now };
  let reload = change.trash;
  for (const task of rows.changed) {
    if (task.id === id) {
      reload = true;
      for (const blocker of task.blockedBy) now.add(blocker);
    } else if (task.blockedBy.includes(id)) {
      reload = true;
      now.add(task.id);
    } else if (linked.has(task.id)) {
      // It stopped being blocked by this one.
      reload = true;
    }
  }
  if (rows.removed.some((gone) => gone === id || linked.has(gone)))
    reload = true;
  return { reload, linked: now };
}
