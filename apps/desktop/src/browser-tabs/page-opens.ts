/** How long after opening a window a page must wait to open another. */
export const OPEN_INTERVAL_MS = 1000;

/**
 * The tabs pages opened (links to new tabs, pop-ups), and when each tab's
 * page last opened one, so no page fills the window.
 */
export class PageOpens {
  readonly #lastOpen = new Map<string, number>();
  readonly #fromPage = new Set<string>();

  /**
   * True when tab `opener`'s page may open a window at `now`, at most one
   * a second; the open is then counted.
   */
  mayOpen(opener: string, now: number): boolean {
    const last = this.#lastOpen.get(opener) ?? -Infinity;
    if (now - last < OPEN_INTERVAL_MS) return false;
    this.#lastOpen.set(opener, now);
    return true;
  }

  /** A page opened tab `id`. */
  opened(id: string): void {
    this.#fromPage.add(id);
  }

  /** True when a page opened tab `id`. */
  fromPage(id: string): boolean {
    return this.#fromPage.has(id);
  }

  /** Tab `id` closed. */
  forget(id: string): void {
    this.#lastOpen.delete(id);
    this.#fromPage.delete(id);
  }
}
