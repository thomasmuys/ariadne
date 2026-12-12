import {
  CALENDAR_RANGES,
  TIMELINE_ZOOMS,
  type CalendarRange,
  type TimelineZoom,
} from '@ariadne/contracts';
import { createCalendarHead } from '../../calendars/calendar-head.ts';
import { shownTitle, type ShownDays } from './shown-days.ts';

/*
 * The row over a database's calendar or timeline (#910): Previous, Today
 * and Next, what is shown, and the calendar's Month and Week or the
 * timeline's zoom, each kept in the view.
 */

const RANGE_NAMES: Record<CalendarRange, string> = {
  month: 'Month',
  week: 'Week',
};
const ZOOM_NAMES: Record<TimelineZoom, string> = {
  day: 'Days',
  week: 'Weeks',
  month: 'Months',
};

export interface DatesHead {
  readonly elements: HTMLElement[];
  render(shown: ShownDays): void;
  /** Nothing to step through yet (loading, no Date property). */
  hide(): void;
}

export function createDatesHead(options: {
  /** Shows the next (1) or previous (-1) stretch, or today (0). */
  go(delta: number): void;
  setRange(range: CalendarRange): void;
  setZoom(zoom: TimelineZoom): void;
}): DatesHead {
  const calendar = createCalendarHead({
    ranges: CALENDAR_RANGES,
    labels: RANGE_NAMES,
    go: options.go,
    setRange: options.setRange,
  });
  const timeline = createCalendarHead({
    ranges: TIMELINE_ZOOMS,
    labels: ZOOM_NAMES,
    label: 'Timeline zoom',
    keys: 'timeline',
    go: options.go,
    setRange: options.setZoom,
  });
  return {
    elements: [calendar.element, timeline.element],
    render(shown) {
      const { layout, settings } = shown;
      calendar.element.hidden = layout !== 'calendar';
      timeline.element.hidden = layout !== 'timeline';
      if (layout === 'calendar') {
        calendar.render(shownTitle(shown), settings.calendarRange);
      } else timeline.render(shownTitle(shown), settings.timelineZoom);
    },
    hide() {
      calendar.element.hidden = true;
      timeline.element.hidden = true;
    },
  };
}
