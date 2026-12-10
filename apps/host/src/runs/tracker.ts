/**
 * Which agent work is in progress, so the host can wait for it before it
 * restarts on a new build. Two kinds count:
 *
 * - Runs the host owns, from `begin()` until their `end` is called.
 * - Agents working over MCP. Their calls stand alone, so an agent counts as
 *   working while a call is in flight and for `quietMs` after its last one:
 *   between calls it is thinking, and a restart then would fail its next call.
 */
export class Runs {
  readonly #quietMs: number;
  readonly #now: () => number;
  #open = 0;
  #lastActivity = Number.NEGATIVE_INFINITY;
  readonly #waiters = new Set<() => void>();
  #timer: NodeJS.Timeout | undefined;

  constructor({
    quietMs = 5 * 60_000,
    now = Date.now,
  }: { quietMs?: number; now?: () => number } = {}) {
    this.#quietMs = quietMs;
    this.#now = now;
  }

  /** Starts a run. Call the returned function once it ends; extra calls do nothing. */
  begin(): () => void {
    this.#open++;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.#open--;
      this.#lastActivity = this.#now();
      this.#check();
    };
  }

  /** Whether any run is in progress or an agent called in the last `quietMs`. */
  get active(): boolean {
    return this.#open > 0 || this.#quietLeft() > 0;
  }

  /** Resolves once no run is active: at once if none is. */
  whenIdle(): Promise<void> {
    if (!this.active) return Promise.resolve();
    return new Promise((resolve) => {
      this.#waiters.add(resolve);
      this.#check();
    });
  }

  #quietLeft(): number {
    return this.#lastActivity + this.#quietMs - this.#now();
  }

  #check(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#waiters.size === 0) return;
    // Open runs call #check when they end.
    if (this.#open > 0) return;
    const left = this.#quietLeft();
    if (left > 0) {
      this.#timer = setTimeout(() => this.#check(), left);
      return;
    }
    const waiters = [...this.#waiters];
    this.#waiters.clear();
    for (const resolve of waiters) resolve();
  }
}
