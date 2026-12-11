import { versionTime } from '../history.ts';

/*
 * When a plan's usage window starts over, in words for the Limits tab and
 * a run stopped by a limit.
 */

const day = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const timeFormat = new Map<string, Intl.DateTimeFormat>();

function format(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale ?? ''} ${JSON.stringify(options)}`;
  let made = timeFormat.get(key);
  if (!made) {
    made = new Intl.DateTimeFormat(locale, options);
    timeFormat.set(key, made);
  }
  return made;
}

/**
 * When a window resets, from now: "today 18:30", "tomorrow 09:00",
 * "Mon 09:00" within the week, else "8 Dec 14:12".
 */
export function resetWhen(iso: string, now: Date, locale?: string): string {
  const date = new Date(iso);
  const time = format(locale, { hour: '2-digit', minute: '2-digit' }).format(
    date,
  );
  const days = Math.round((day(date) - day(now)) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `tomorrow ${time}`;
  if (days > 1 && days < 7)
    return `${format(locale, { weekday: 'short' }).format(date)} ${time}`;
  return versionTime(iso, now, locale);
}
