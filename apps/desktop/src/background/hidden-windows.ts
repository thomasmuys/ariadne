/** How long a window waits hidden in the tray before it is closed for real. */
const HIDDEN_CLOSE_MS = 10 * 60_000;
/** How soon a window kept for its sound, or its edits, is looked at again. */
const HIDDEN_RECHECK_MS = 60_000;

export interface HiddenWindowsOptions<W> {
  /** Whether a tab or page in the window is playing sound now. */
  isAudible(window: W): boolean;
  /**
   * Saves and closes the window; resolves to false when it stays open
   * (its edits could not be saved).
   */
  close(window: W): Promise<boolean>;
  delayMs?: number;
  recheckMs?: number;
}

/**
 * Frees the memory of windows hidden in the tray (epic #1012): one that
 * stays hidden for ten minutes is closed for real, so only the app's main
 * process and the host stay. Shown again before then, it comes back at
 * once. One playing sound is kept, like a minimised browser, and looked at
 * again a minute later; so is one whose edits did not save.
 */
export class HiddenWindows<W extends object> {
  readonly #timers = new Map<W, ReturnType<typeof setTimeout>>();
  readonly #options: HiddenWindowsOptions<W>;

  constructor(options: HiddenWindowsOptions<W>) {
    this.#options = options;
  }

  /** The window was hidden: closes it later unless shown first. */
  hidden(window: W): void {
    this.#arm(window, this.#options.delayMs ?? HIDDEN_CLOSE_MS);
  }

  /** The window shows again, or closed on its own. */
  shown(window: W): void {
    clearTimeout(this.#timers.get(window));
    this.#timers.delete(window);
  }

  /** Whether `window` waits to be closed. */
  waiting(window: W): boolean {
    return this.#timers.has(window);
  }

  #arm(window: W, ms: number): void {
    clearTimeout(this.#timers.get(window));
    const timer = setTimeout(() => this.#due(window), ms);
    // Never what keeps a process alive (tests, a quit in progress).
    timer.unref();
    this.#timers.set(window, timer);
  }

  #due(window: W): void {
    const recheck = this.#options.recheckMs ?? HIDDEN_RECHECK_MS;
    if (this.#options.isAudible(window)) {
      this.#arm(window, recheck);
      return;
    }
    void this.#options.close(window).then(
      (closed) => {
        // Shown again while it saved: it stays as it is.
        if (!this.#timers.has(window)) return;
        if (closed) this.#timers.delete(window);
        else this.#arm(window, recheck);
      },
      (error: unknown) => {
        console.warn('[background] could not close a hidden window', error);
        if (this.#timers.has(window)) this.#arm(window, recheck);
      },
    );
  }
}
