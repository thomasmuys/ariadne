import { TRASH_DAYS } from '@ariadne/contracts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How often the host deletes what stayed in a trash too long. */
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** The time before which things went to the trash `days` days before `at`. */
export function trashCutoff(at: Date, days = TRASH_DAYS): string {
  return new Date(at.getTime() - days * DAY_MS).toISOString();
}

/** Runs `purge` now and then hourly. Returns a stop function. */
export function purgeHourly(purge: () => unknown, what: string): () => void {
  const run = () => {
    try {
      purge();
    } catch (error) {
      console.error(`[host] emptying old ${what} failed`, error);
    }
  };
  run();
  const timer = setInterval(run, PURGE_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
