import type { MailSchedule } from './scheduled.ts';
import type { MailSnoozes } from './snoozes.ts';

/** How soon after the host starts it looks for mail due while it was off. */
const FIRST_CHECK_MS = 2_000;
/** How often it looks: snoozed mail comes back and scheduled mail goes at most this late. */
const CHECK_EVERY_MS = 15_000;

/**
 * Brings snoozed mail back and sends scheduled mail when their time comes.
 * Like task reminders it checks now and then rather than setting a timer
 * per item, so a computer that sleeps or changes its clock still does each
 * one, late at worst; mail due while Ariadne was closed is done at the
 * first check after it starts (scheduled mail once the app hands over the
 * account's secret).
 */
export class MailLaterClock {
  readonly #snoozes: Pick<MailSnoozes, 'wake' | 'settle' | 'any'>;
  readonly #schedule: Pick<MailSchedule, 'sendDue'>;
  readonly #changed: () => void;
  #timers: NodeJS.Timeout[] = [];
  readonly #syncedAt: () => string | null | undefined;
  /** The mail check the snoozes were last settled after. */
  #settled: { after: string | null | undefined } | undefined;

  constructor(options: {
    snoozes: Pick<MailSnoozes, 'wake' | 'settle' | 'any'>;
    schedule: Pick<MailSchedule, 'sendDue'>;
    /** When the inbox was last checked on the server. */
    syncedAt: () => string | null | undefined;
    /** The inbox changed: snoozed mail came back. */
    changed: () => void;
  }) {
    this.#syncedAt = options.syncedAt;
    this.#snoozes = options.snoozes;
    this.#schedule = options.schedule;
    this.#changed = options.changed;
  }

  /** Checks a moment after start, then every few seconds, until `close`. */
  every(): void {
    const check = () =>
      void this.check().catch((error: unknown) =>
        console.warn('[mail] later check failed', error),
      );
    this.#timers.push(
      setTimeout(check, FIRST_CHECK_MS).unref(),
      setInterval(check, CHECK_EVERY_MS).unref(),
    );
  }

  /**
   * Brings back due snoozed mail, ends the snoozes a new message ended
   * (once after each mail check), and sends due scheduled mail.
   */
  async check(): Promise<void> {
    let changed = this.#snoozes.wake() > 0;
    const after = this.#syncedAt();
    if (!this.#settled || this.#settled.after !== after) {
      this.#settled = { after };
      if (this.#snoozes.any()) changed = this.#snoozes.settle() || changed;
    }
    if (changed) this.#changed();
    await this.#schedule.sendDue();
  }

  close(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
  }
}
