/** One formatter each, since a long table draws a day per row (#799). */
const SHORT_DAY = {
  thisYear: new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }),
  otherYear: new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }),
};

/** A day in the system's locale: "14 Dec", with the year when not this one's. */
export function shortDay(day: string, today: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const format =
    day.slice(0, 4) === today.slice(0, 4)
      ? SHORT_DAY.thisYear
      : SHORT_DAY.otherYear;
  return format.format(Date.UTC(y, m - 1, d));
}
