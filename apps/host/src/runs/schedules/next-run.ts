import type { ScheduleWhen } from '@ariadne/contracts';

/** Whether a schedule runs on a day of the week (0 is Sunday). */
function runsOn(when: ScheduleWhen, weekday: number): boolean {
  switch (when.repeat) {
    case 'daily':
      return true;
    case 'weekdays':
      return weekday >= 1 && weekday <= 5;
    case 'weekly':
      return weekday === when.weekday;
  }
}

/**
 * The first time after `after` that `when` names, in the computer's own
 * time zone. A time that a clock change skips (02:30 when clocks go from
 * 02:00 to 03:00) comes an hour later that day, as `Date` places it.
 */
export function nextRunAt(when: ScheduleWhen, after: Date): Date {
  const [hours = 0, minutes = 0] = when.time.split(':').map(Number);
  // Eight days always reach the next one, even a weekly time just passed.
  for (let day = 0; day <= 7; day += 1) {
    const at = new Date(
      after.getFullYear(),
      after.getMonth(),
      after.getDate() + day,
      hours,
      minutes,
    );
    if (at > after && runsOn(when, at.getDay())) return at;
  }
  throw new Error(`No next run for ${JSON.stringify(when)}`);
}
