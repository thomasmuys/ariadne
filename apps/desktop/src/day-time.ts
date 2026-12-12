/** Formats a time of day. */
export type TimeFormat = (date: Date) => string;

/** A time of day in the system's own words, 24-hour: 14:30. */
export const clockTime: TimeFormat = (date) =>
  date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

/** A time from `now`'s point of view: 14:30, tomorrow 09:00, Mon 09:00, 24 Dec. */
export function when(
  date: Date,
  now: Date,
  time: TimeFormat = clockTime,
): string {
  const days = dayNumber(date) - dayNumber(now);
  if (days <= 0) return time(date);
  if (days === 1) return `tomorrow ${time(date)}`;
  if (days < 7)
    return `${date.toLocaleDateString('en-GB', { weekday: 'short' })} ${time(date)}`;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Days since the epoch in local time, so midnight splits days. */
function dayNumber(date: Date): number {
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000,
  );
}
