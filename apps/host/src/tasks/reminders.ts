import type { TaskStore } from './store.ts';

/** How soon after the host starts it looks for reminders missed while off. */
const FIRST_CHECK_MS = 2_000;
/** How often it looks for due reminders: one fires at most this late. */
const CHECK_EVERY_MS = 10_000;

/**
 * Tells the desktop app when a task reminder is due, so it takes it
 * (`tasks.takeReminders`) and shows a notification. Like run schedules, it
 * checks now and then rather than setting a timer per reminder, so a
 * computer that sleeps or changes its clock still fires each one, late at
 * worst. It keeps telling until the reminder is taken: an app that was not
 * connected yet hears on its next check, and takes due ones when it connects.
 */
export class ReminderClock {
  readonly #tasks: Pick<TaskStore, 'hasDueReminders'>;
  readonly #now: () => Date;
  readonly #due: () => void;
  #timers: NodeJS.Timeout[] = [];

  constructor(options: {
    tasks: Pick<TaskStore, 'hasDueReminders'>;
    now: () => Date;
    /** A reminder is due. */
    due: () => void;
  }) {
    this.#tasks = options.tasks;
    this.#now = options.now;
    this.#due = options.due;
  }

  /** Checks a moment after start, then every few seconds, until `close`. */
  every(): void {
    const check = () => {
      try {
        this.check();
      } catch (error) {
        console.warn('[reminders] check failed', error);
      }
    };
    this.#timers.push(
      setTimeout(check, FIRST_CHECK_MS).unref(),
      setInterval(check, CHECK_EVERY_MS).unref(),
    );
  }

  /** Tells, if a reminder is due now. */
  check(): void {
    if (this.#tasks.hasDueReminders(this.#now())) this.#due();
  }

  close(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
  }
}
