import type { TimelineZoom } from '@ariadne/contracts';
import { daysBetween } from '@ariadne/database';
import { addDays } from '../tasks/task-calendar.ts';

/*
 * The timeline's time axis (#910): which days it shows at a zoom, how wide
 * a day is, where an item's bar goes, and the months and days written over
 * it. Days are `YYYY-MM-DD`, worked out at noon UTC, clear of daylight
 * saving.
 */

export interface Zoom {
  /** Pixels per day. */
  dayWidth: number;
  /** Days shown at once. */
  days: number;
  /** Days Previous and Next move by. */
  step: number;
}

export const ZOOMS: Record<TimelineZoom, Zoom> = {
  day: { dayWidth: 40, days: 42, step: 14 },
  week: { dayWidth: 12, days: 140, step: 28 },
  month: { dayWidth: 4, days: 392, step: 91 },
};

/** Monday of the week holding `day`. */
function mondayOf(day: string): string {
  const weekday = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(day, -weekday);
}

/** The first day shown when `anchor` should show, a quarter of the way in. */
export function windowStart(anchor: string, zoom: TimelineZoom): string {
  return mondayOf(addDays(anchor, -Math.floor(ZOOMS[zoom].days / 4)));
}

/** The day under `x` pixels from the start of the axis. */
export function dayAt(start: string, x: number, zoom: TimelineZoom): string {
  return addDays(start, Math.floor(x / ZOOMS[zoom].dayWidth));
}

/** Where a bar goes, in days from the axis's start, cut to the days shown. */
export interface BarPlace {
  /** Days from the start to the bar's first day shown. */
  from: number;
  /** Days the bar covers on screen. */
  length: number;
  /** The span starts before the days shown, or ends after them. */
  cutStart: boolean;
  cutEnd: boolean;
}

/**
 * The bar of a span from `first` to `last` on an axis starting on `start`,
 * or where it lies when none of it shows.
 */
export function barPlace(
  span: { start: string; end: string },
  start: string,
  zoom: TimelineZoom,
): BarPlace | 'before' | 'after' {
  const { days } = ZOOMS[zoom];
  const from = daysBetween(start, span.start);
  const to = daysBetween(start, span.end) + 1;
  if (to <= 0) return 'before';
  if (from >= days) return 'after';
  const shownFrom = Math.max(0, from);
  return {
    from: shownFrom,
    length: Math.min(days, to) - shownFrom,
    cutStart: from < 0,
    cutEnd: to > days,
  };
}

/** A label over the axis, `length` days long from `offset`. */
export interface ScaleMark {
  label: string;
  /** The label for screen readers and tooltips, when it says more. */
  long: string;
  offset: number;
  length: number;
}

const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    ...options,
    timeZone: 'UTC',
  });

/** Runs of days that share `keyOf`, labelled by their first day. */
function runs(
  start: string,
  days: number,
  keyOf: (day: string) => string,
  label: (day: string) => Pick<ScaleMark, 'label' | 'long'>,
): ScaleMark[] {
  const marks: ScaleMark[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const day = addDays(start, offset);
    const last = marks.at(-1);
    if (last && keyOf(addDays(start, last.offset)) === keyOf(day)) {
      last.length += 1;
    } else {
      marks.push({ ...label(day), offset, length: 1 });
    }
  }
  return marks;
}

/**
 * What the axis says: its months on top, then each day (zoomed in to
 * days) or each week (to weeks); zoomed out to months, the months alone.
 */
export function scaleMarks(
  start: string,
  zoom: TimelineZoom,
): { months: ScaleMark[]; ticks: ScaleMark[] } {
  const { days } = ZOOMS[zoom];
  const months = runs(
    start,
    days,
    (day) => day.slice(0, 7),
    (day) => {
      const long = format(day, { month: 'long', year: 'numeric' });
      const short = zoom === 'month' ? { month: 'short' as const } : {};
      return { label: zoom === 'month' ? format(day, short) : long, long };
    },
  );
  if (zoom === 'month') return { months, ticks: [] };
  const ticks =
    zoom === 'day'
      ? runs(
          start,
          days,
          (day) => day,
          (day) => ({
            label: String(Number(day.slice(8))),
            long: format(day, {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            }),
          }),
        )
      : runs(start, days, mondayOf, (day) => ({
          label: String(Number(day.slice(8))),
          long: `Week of ${format(day, { day: 'numeric', month: 'long' })}`,
        }));
  return { months, ticks };
}

/** What the timeline shows, in words: "7 Dec 2026 – 17 Jan 2027". */
export function windowTitle(start: string, zoom: TimelineZoom): string {
  const end = addDays(start, ZOOMS[zoom].days - 1);
  const words = (day: string) =>
    format(day, { day: 'numeric', month: 'short', year: 'numeric' });
  return `${words(start)} – ${words(end)}`;
}
