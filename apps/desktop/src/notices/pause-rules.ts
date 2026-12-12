/**
 * The rules of Pause notifications (#1043), apart from Electron and the
 * file system so windows share them and tests reach them.
 */

/**
 * How long to pause notifications: an hour, until 08:00 the next morning,
 * or until the user turns them back on.
 */
export type PauseChoice = 'hour' | 'morning' | 'manual';

export const PAUSE_CHOICES: readonly PauseChoice[] = [
  'hour',
  'morning',
  'manual',
];

/** Whether notifications are paused, and until when (null: until resumed). */
export type PauseState =
  { paused: false } | { paused: true; until: string | null };

/** The hour a pause "until tomorrow" ends, in local time. */
const MORNING_HOUR = 8;
const HOUR_MS = 60 * 60 * 1000;

/**
 * When a pause chosen at `now` ends, or null for one that lasts until the
 * user resumes. Until the morning is the next 08:00: the same day before
 * 08:00, so a pause at 01:00 ends after the night, not a day later.
 */
export function pauseEnd(choice: PauseChoice, now: Date): Date | null {
  if (choice === 'manual') return null;
  if (choice === 'hour') return new Date(now.getTime() + HOUR_MS);
  const end = new Date(now);
  end.setHours(MORNING_HOUR, 0, 0, 0);
  if (end <= now) end.setDate(end.getDate() + 1);
  return end;
}

/** The words for each choice, as menus and Settings offer it at `now`. */
export function pauseChoiceLabel(choice: PauseChoice, now: Date): string {
  switch (choice) {
    case 'hour':
      return 'For 1 hour';
    case 'morning':
      return now.getHours() < MORNING_HOUR
        ? 'Until 08:00'
        : 'Until tomorrow 08:00';
    case 'manual':
      return 'Until I turn them back on';
  }
}

/** A pause as stored: undefined when the file holds none or not one of ours. */
export function parsePause(data: unknown): PauseState | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const { until } = data as { until?: unknown };
  if (until === null) return { paused: true, until: null };
  if (typeof until !== 'string' || Number.isNaN(Date.parse(until)))
    return undefined;
  return { paused: true, until: new Date(until).toISOString() };
}
