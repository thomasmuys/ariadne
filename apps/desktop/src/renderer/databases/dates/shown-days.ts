import type { DatabaseViewSettings } from '@ariadne/contracts';
import {
  calendarKey,
  timelineKey,
  undatedKey,
  type DatedItem,
} from '../../date-views/dated-item.ts';
import {
  windowStart,
  windowTitle,
  ZOOMS,
} from '../../date-views/timeline-scale.ts';
import {
  addDays,
  calendarTitle,
  calendarWeeks,
  shiftAnchor,
} from '../../tasks/task-calendar.ts';

/*
 * The days a database's calendar or timeline shows (#910), from the day
 * it is turned to and the view's range or zoom: where Previous and Next
 * go, what the head says, and where an item is reached by the keyboard.
 */

export type DatesLayout = 'calendar' | 'timeline';

export interface ShownDays {
  layout: DatesLayout;
  /** The day turned to: in the month or week, a quarter into the timeline. */
  anchor: string;
  settings: Pick<DatabaseViewSettings, 'calendarRange' | 'timelineZoom'>;
}

/** The first and last day shown. */
export function shownSpan(shown: ShownDays): { first: string; last: string } {
  if (shown.layout === 'calendar') {
    const days = calendarWeeks(shown.anchor, shown.settings.calendarRange);
    const first = days[0]?.[0] ?? shown.anchor;
    return { first, last: days.at(-1)?.[6] ?? first };
  }
  const zoom = shown.settings.timelineZoom;
  const first = windowStart(shown.anchor, zoom);
  return { first, last: addDays(first, ZOOMS[zoom].days - 1) };
}

/** Whether `day` is among the days shown. */
export function showsDay(shown: ShownDays, day: string): boolean {
  const { first, last } = shownSpan(shown);
  return day >= first && day <= last;
}

/** The day turned to after the next (1) or previous (-1) stretch, or today (0). */
export function turned(shown: ShownDays, delta: number, today: string): string {
  if (delta === 0) return today;
  if (shown.layout === 'calendar') {
    return shiftAnchor(shown.anchor, shown.settings.calendarRange, delta);
  }
  return addDays(shown.anchor, delta * ZOOMS[shown.settings.timelineZoom].step);
}

/** What the head says: "December 2026", or the timeline's first and last day. */
export function shownTitle(shown: ShownDays): string {
  if (shown.layout === 'calendar') {
    return calendarTitle(shown.anchor, shown.settings.calendarRange);
  }
  const zoom = shown.settings.timelineZoom;
  return windowTitle(windowStart(shown.anchor, zoom), zoom);
}

/**
 * The focus key the keyboard reaches `item` by: in the No date list, its
 * row on the timeline, or its first day shown on the calendar.
 */
export function itemKey(
  shown: ShownDays,
  item: Pick<DatedItem, 'id' | 'start' | 'end'>,
): string {
  const { id, start } = item;
  if (start === null) return undatedKey(id);
  if (shown.layout === 'timeline') return timelineKey(id);
  const { first } = shownSpan(shown);
  const day = start < first && (item.end ?? start) >= first ? first : start;
  return calendarKey(day, id);
}
