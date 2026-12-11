import { didAction } from '../tips/actions.ts';
import {
  calendarKeyAct,
  CALENDAR_RANGE_KEY,
  inRange,
  parseCalendarRange,
  shiftRange,
  type CalendarKeyAct,
  type CalendarRange,
} from './calendar-range.ts';

/** Where the Calendar view is: the range it shows and the day it holds. */
export interface CalendarPlace {
  readonly range: CalendarRange;
  /** A day in the range shown, `YYYY-MM-DD`. */
  readonly anchor: string;
  /** Turns the calendar, goes to today, or picks a range. */
  act(what: CalendarKeyAct): void;
  /** Shows `range` around `day`, the day held when left out; keeps it for next time. */
  setRange(range: CalendarRange, day?: string): void;
  /** Shows the range around `day`. */
  go(day: string): void;
  /**
   * Holds `day` from the next draw on when it is not shown, without drawing:
   * a task moved by key past the days shown stays in view with its focus.
   */
  follow(day: string): void;
}

/**
 * The range and day the Calendar view shows. The range picked last is
 * kept in `storage` across restarts; the day starts at today. `moved`
 * runs after every change.
 */
export function createCalendarPlace({
  storage,
  today,
  moved,
}: {
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  today(): string;
  moved(): void;
}): CalendarPlace {
  let range: CalendarRange = 'week';
  try {
    range = parseCalendarRange(storage.getItem(CALENDAR_RANGE_KEY));
  } catch {
    // Storage unavailable: a week.
  }
  let anchor = today();

  function go(day: string): void {
    anchor = day;
    moved();
  }

  function setRange(value: CalendarRange, day = anchor): void {
    range = value;
    try {
      storage.setItem(CALENDAR_RANGE_KEY, value);
    } catch {
      // Not remembered, but the view still changes.
    }
    go(day);
  }

  return {
    get range() {
      return range;
    },
    get anchor() {
      return anchor;
    },
    go,
    setRange,
    follow(day) {
      if (!inRange(day, anchor, range)) anchor = day;
    },
    act(what) {
      if (what === 'today') go(today());
      else if (what === 'previous') go(shiftRange(anchor, range, -1));
      else if (what === 'next') go(shiftRange(anchor, range, 1));
      else setRange(what);
    },
  };
}

/** T, the arrows and D, W and M in `area` act on the calendar's place. */
export function listenForCalendarKeys(
  area: HTMLElement,
  place: Pick<CalendarPlace, 'act'>,
): void {
  area.addEventListener('keydown', (event) => {
    const what = calendarKeyAct(event);
    // A held arrow would race through the weeks.
    if (!what || event.repeat) return;
    event.preventDefault();
    didAction('calendar-key-used');
    place.act(what);
  });
}
