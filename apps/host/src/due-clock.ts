/** How soon after the host starts it looks for what came due while off. */
const FIRST_CHECK_MS = 2_000;
/** How often it looks by default: something due is told at most this late. */
const CHECK_EVERY_MS = 10_000;

/**
 * Tells the desktop app when something it shows at a time is due (a task
 * reminder, a meeting's notification), so it takes it and shows a
 * notification. It checks now and then rather than setting a timer per
 * item, so a computer that sleeps or changes its clock still tells each
 * one, late at worst. It keeps telling until the item is taken: an app that
 * was not connected yet hears on its next check, and takes due ones when it
 * connects.
 */
export class DueClock {
  readonly #isDue: () => boolean;
  readonly #due: () => void;
  readonly #name: string;
  readonly #everyMs: number;
  #timers: NodeJS.Timeout[] = [];

  constructor(options: {
    /** Whether something is due now. */
    isDue: () => boolean;
    /** Something is due. */
    due: () => void;
    /** What it tells about, for the log. */
    name: string;
    everyMs?: number;
  }) {
    this.#isDue = options.isDue;
    this.#due = options.due;
    this.#name = options.name;
    this.#everyMs = options.everyMs ?? CHECK_EVERY_MS;
  }

  /** Checks a moment after start, then every few seconds, until `close`. */
  every(): void {
    const check = () => {
      try {
        this.check();
      } catch (error) {
        console.warn(`[${this.#name}] check failed`, error);
      }
    };
    this.#timers.push(
      setTimeout(check, FIRST_CHECK_MS).unref(),
      setInterval(check, this.#everyMs).unref(),
    );
  }

  /** Tells, if something is due now. */
  check(): void {
    if (this.#isDue()) this.#due();
  }

  close(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
  }
}
