/** The host follows at most this many runs per connection (`runs.watch`). */
export const MAX_WATCHED_RUNS = 100;

/**
 * Which runs each window shows, so the main process can tell the host which
 * runs' events to send and pass each run's events only to the windows that
 * show it. Windows share one host connection, and `runs.watch` replaces the
 * connection's whole list, so only the main process may call it.
 */
export class RunWatch<Window> {
  #watching = new Map<Window, ReadonlySet<string>>();

  /** Sets a window's runs. Returns true when the union changed. */
  set(window: Window, ids: readonly string[]): boolean {
    const before = this.ids();
    this.#watching.set(window, new Set(ids));
    return !sameIds(before, this.ids());
  }

  /** Forgets a closed window. Returns true when the union changed. */
  remove(window: Window): boolean {
    const before = this.ids();
    this.#watching.delete(window);
    return !sameIds(before, this.ids());
  }

  /** Every watched run, in a stable order, capped at what the host takes. */
  ids(): string[] {
    const all = new Set<string>();
    for (const ids of this.#watching.values())
      for (const id of ids) all.add(id);
    return [...all].sort().slice(0, MAX_WATCHED_RUNS);
  }

  /** The windows that show run `runId`. */
  targets(runId: string): Window[] {
    return [...this.#watching.entries()]
      .filter(([, ids]) => ids.has(runId))
      .map(([window]) => window);
  }
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
