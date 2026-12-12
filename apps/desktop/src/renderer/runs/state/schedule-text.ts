import type {
  RunSchedule,
  ScheduleRepeat,
  ScheduleWhen,
} from '@ariadne/contracts';

/** What the repeat picker shows for each choice. */
export const REPEAT_LABEL: Record<ScheduleRepeat, string> = {
  daily: 'Every day',
  weekdays: 'Weekdays',
  weekly: 'Every week',
};

/** The days of the week, Sunday first, as `Date.getDay` counts them. */
export const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

/** When a schedule runs, in words: `Weekdays at 08:00`. */
export function describeWhen({ repeat, weekday, time }: ScheduleWhen): string {
  if (repeat === 'weekly')
    return `Every ${WEEKDAY_NAMES[weekday ?? 0]} at ${time}`;
  return `${REPEAT_LABEL[repeat]} at ${time}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** When its next run starts, or that it is paused. */
export function describeNext(
  {
    paused,
    nextRunAt,
    archivedProject,
  }: Pick<RunSchedule, 'paused' | 'nextRunAt' | 'archivedProject'>,
  now = new Date(),
): string {
  if (archivedProject !== null) return 'Paused, archived project';
  if (paused || nextRunAt === null) return 'Paused';
  const next = new Date(nextRunAt);
  // On the same 24-hour clock as the time the schedule names.
  const time = `${pad(next.getHours())}:${pad(next.getMinutes())}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (next.toDateString() === now.toDateString()) return `Next today, ${time}`;
  if (next.toDateString() === tomorrow.toDateString())
    return `Next tomorrow, ${time}`;
  const day = next.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  return `Next ${day}, ${time}`;
}
