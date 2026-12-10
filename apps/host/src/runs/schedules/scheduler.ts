import type { AgentRun, RunSchedule } from '@ariadne/contracts';
import { thrownText } from '../records/text.ts';
import type { ScheduleStore } from './store.ts';

/** How soon after the host starts it looks for runs missed while it was off. */
const FIRST_CHECK_MS = 5_000;
/** How often it looks for due schedules: a run starts at most this late. */
const CHECK_EVERY_MS = 15_000;

/**
 * Starts the runs of due schedules. It checks now and then rather than
 * setting a timer per schedule, so a computer that sleeps or changes its
 * clock still starts each one, late at worst, and only once per time.
 */
export class Scheduler {
  readonly #store: ScheduleStore;
  readonly #start: (schedule: RunSchedule) => Promise<AgentRun>;
  readonly #now: () => Date;
  readonly #changed: () => void;
  /** The check under way; `close` waits for it. */
  #checking: Promise<void> | undefined;
  #timers: NodeJS.Timeout[] = [];
  #closed = false;

  constructor(options: {
    store: ScheduleStore;
    /** Starts a schedule's run, as the user's Start would. */
    start: (schedule: RunSchedule) => Promise<AgentRun>;
    now: () => Date;
    /** A schedule started a run, or failed to. */
    changed: () => void;
  }) {
    this.#store = options.store;
    this.#start = options.start;
    this.#now = options.now;
    this.#changed = options.changed;
  }

  /** Checks a moment after start, then every few seconds, until `close`. */
  every({
    firstMs = FIRST_CHECK_MS,
    everyMs = CHECK_EVERY_MS,
  }: { firstMs?: number; everyMs?: number } = {}): void {
    const check = () =>
      void this.check().catch((error: unknown) => {
        console.warn('[schedules] check failed', error);
      });
    this.#timers.push(
      setTimeout(check, firstMs).unref(),
      setInterval(check, everyMs).unref(),
    );
  }

  /** Starts every due schedule's run once. A check under way is shared. */
  check(): Promise<void> {
    if (this.#closed) return Promise.resolve();
    this.#checking ??= this.#startDue().finally(() => {
      this.#checking = undefined;
    });
    return this.#checking;
  }

  /** Stops checking and waits for runs being started. */
  async close(): Promise<void> {
    this.#closed = true;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
    await this.#checking;
  }

  async #startDue(): Promise<void> {
    const now = this.#now();
    for (const { id } of this.#store.due(now)) {
      if (this.#closed) return;
      // Read again: the user may have changed it while an earlier run started.
      const fresh = this.#store.advance(id, now);
      if (!fresh) continue;
      try {
        const run = await this.#start(fresh);
        this.#store.started(id, { runId: run.id });
      } catch (error) {
        // Said where the schedule is listed, not in a dialog: the user may
        // be away, and the next time tries again.
        this.#store.started(id, { problem: thrownText(error) });
      }
      this.#changed();
    }
  }
}
