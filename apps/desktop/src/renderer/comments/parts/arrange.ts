import type { Comment, CommentThread } from '@ariadne/contracts';

/** The threads not resolved yet. */
export function openThreads(
  threads: readonly CommentThread[],
): CommentThread[] {
  return threads.filter((thread) => !thread.resolvedAt);
}

/**
 * Open threads in page order, by where their passage starts (`placeOf`);
 * threads whose passage is gone come last, in the order they were.
 */
export function inPageOrder(
  threads: readonly CommentThread[],
  placeOf: (threadId: string) => number | undefined,
): CommentThread[] {
  return openThreads(threads)
    .map((thread) => ({ thread, at: placeOf(thread.id) }))
    .sort(
      (a, b) =>
        (a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER),
    )
    .map(({ thread }) => thread);
}

/** `threads` with `thread` from the host in place of the one shown, or added. */
export function withThread(
  threads: readonly CommentThread[],
  thread: CommentThread,
): CommentThread[] {
  return threads.some((t) => t.id === thread.id)
    ? threads.map((t) => (t.id === thread.id ? thread : t))
    : [...threads, thread];
}

/**
 * The newest comment someone else wrote since `seen` (comment ids already
 * shown), and the ids shown now. Before a page's first load (`seen`
 * undefined) nothing is new.
 */
export function newestFromOthers(
  threads: readonly CommentThread[],
  seen: ReadonlySet<string> | undefined,
): { newest: Comment | undefined; seen: Set<string> } {
  const all = threads.flatMap((thread) => thread.comments);
  const fresh = seen
    ? all.filter((c) => !seen.has(c.id) && c.author !== 'user')
    : [];
  return { newest: fresh.at(-1), seen: new Set(all.map((c) => c.id)) };
}

/** A comment's time: the hour today, the day before that. */
export function when(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return now.toDateString() === date.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
