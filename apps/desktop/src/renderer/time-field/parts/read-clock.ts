import { clockTime } from '../../task-words/read-task-words.ts';

/**
 * The time of day typed in a time field, as `HH:MM`, or undefined when the
 * words are no time. Takes what Add a task reads (`14:00`, `9:30`, `2pm`,
 * `2:30 pm`) and what a time box is typed as: an hour alone (`9`), digits
 * without a colon (`930`, `1430`) and a dot or `h` between (`14.30`, `14h30`).
 */
export function readClock(text: string): string | undefined {
  if (text.length > 20) return undefined;
  const key = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/([ap])\.?m\.?$/, '$1m')
    .replace(/[.h](?=\d\d)/, ':');
  const digits = /^(\d{1,2}?)(\d{2})?$/.exec(key);
  const time = digits
    ? clockTime(
        digits[2] === undefined ? `${key}:00` : `${digits[1]}:${digits[2]}`,
      )
    : clockTime(key);
  if (!time) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(time[0])}:${pad(time[1])}`;
}
