import {
  daysCovered,
  localClock,
  type Clock,
  type DayEvent,
} from '../calendars/day-events.ts';

export const DAY_MINUTES = 24 * 60;
/** The shortest an event is drawn, so a five-minute one still has a line. */
export const MIN_BLOCK_MINUTES = 20;

/** A clock that also says where in its day an instant falls. */
export interface GridClock extends Clock {
  /** Minutes since the local midnight of the day the instant falls on. */
  minutesOf(instant: string): number;
}

export const localGridClock: GridClock = {
  ...localClock,
  minutesOf(instant) {
    const date = new Date(instant);
    return date.getHours() * 60 + date.getMinutes();
  },
};

/** A timed event placed in a day's column of the time grid. */
export interface TimedBlock {
  shown: DayEvent;
  /** Minutes from the day's start to where it starts on this day. */
  top: number;
  /** Minutes from the day's start to where it ends on this day. */
  bottom: number;
  /** The column it sits in among the events it overlaps, from 0. */
  column: number;
  /** How many columns its group of overlapping events has. */
  columns: number;
  /** How many columns it takes, widening into free ones on its right. */
  span: number;
}

/**
 * True for an event the time grid can't place in one day's column: all
 * day, or a day or more long. Those sit in the all-day row instead.
 */
export function inAllDayRow(shown: DayEvent): boolean {
  const { event } = shown;
  return (
    event.allDay ||
    Date.parse(event.end) - Date.parse(event.start) >= DAY_MINUTES * 60_000
  );
}

/** Where a timed event starts and ends within `day`, in minutes. */
function minutesOn(
  shown: DayEvent,
  day: string,
  clock: GridClock,
): { top: number; bottom: number } {
  const { event } = shown;
  const { first, last } = daysCovered(event, clock);
  const top = day === first ? clock.minutesOf(event.start) : 0;
  if (day !== last) return { top, bottom: DAY_MINUTES };
  if (Date.parse(event.end) <= Date.parse(event.start)) {
    return { top, bottom: top };
  }
  const ends = clock.minutesOf(event.end);
  // An event that ends at midnight ends at the bottom of its last day.
  const bottom =
    ends === 0 && clock.dayOf(event.end) !== day ? DAY_MINUTES : ends;
  return { top, bottom: Math.max(bottom, top) };
}

/** The end an event is drawn to: at least this tall, so none covers another. */
const drawnEnd = (block: { top: number; bottom: number }) =>
  Math.max(block.bottom, block.top + MIN_BLOCK_MINUTES);

/**
 * Places a day's timed events in its column: events that overlap sit side
 * by side, each group of them as wide as the column, and an event widens
 * into columns on its right that nothing beside it uses.
 */
export function layoutDay(
  events: readonly DayEvent[],
  day: string,
  clock: GridClock = localGridClock,
): TimedBlock[] {
  const placed = events
    .filter((shown) => !inAllDayRow(shown))
    .map((shown) => ({ shown, ...minutesOn(shown, day, clock) }))
    .sort(
      (a, b) =>
        a.top - b.top ||
        b.bottom - a.bottom ||
        a.shown.event.title.localeCompare(b.shown.event.title),
    );
  const blocks: TimedBlock[] = [];
  let group: TimedBlock[] = [];
  let groupEnd = -1;
  for (const item of placed) {
    if (item.top >= groupEnd) {
      finishGroup(group);
      group = [];
    }
    const column = freeColumn(group, item.top);
    const block = { ...item, column, columns: 1, span: 1 };
    group.push(block);
    blocks.push(block);
    groupEnd = Math.max(groupEnd, drawnEnd(item));
  }
  finishGroup(group);
  return blocks;
}

/** The first column whose events have all ended by `top`. */
function freeColumn(group: readonly TimedBlock[], top: number): number {
  const ends: number[] = [];
  for (const block of group) {
    ends[block.column] = Math.max(ends[block.column] ?? 0, drawnEnd(block));
  }
  const free = ends.findIndex((end) => end <= top);
  return free === -1 ? ends.length : free;
}

/** Gives a finished group its column count, and each block its width. */
function finishGroup(group: TimedBlock[]): void {
  const columns = Math.max(0, ...group.map((block) => block.column + 1));
  for (const block of group) {
    block.columns = columns;
    let span = 1;
    while (
      block.column + span < columns &&
      !group.some(
        (other) =>
          other.column === block.column + span &&
          other.top < drawnEnd(block) &&
          block.top < drawnEnd(other),
      )
    ) {
      span += 1;
    }
    block.span = span;
  }
}

/** Something in the all-day row, over the days from `first` to `last`. */
export interface AllDayItem<T> {
  item: T;
  first: string;
  last: string;
}

/** An all-day item placed in the row: columns and its lane, from 0. */
export interface AllDayBar<T> {
  item: T;
  /** The first and last column it covers among the days shown. */
  start: number;
  end: number;
  /** Its line in the row; items over the same days take different lanes. */
  lane: number;
  /** It started before the first day shown, or goes on after the last. */
  continuesBefore: boolean;
  continuesAfter: boolean;
}

/**
 * Lays the all-day row out as bars over the days they cover, longest
 * first, each in the first lane free over all of its days. Items that miss
 * the days shown are left out.
 */
export function allDayBars<T>(
  items: readonly AllDayItem<T>[],
  days: readonly string[],
): AllDayBar<T>[] {
  const firstDay = days[0];
  const lastDay = days.at(-1);
  if (firstDay === undefined || lastDay === undefined) return [];
  const column = (day: string) => {
    const index = days.indexOf(day);
    return index === -1 ? (day < firstDay ? 0 : days.length - 1) : index;
  };
  const sorted = items
    .filter(({ first, last }) => last >= firstDay && first <= lastDay)
    .map(({ item, first, last }) => ({
      item,
      start: column(first),
      end: column(last),
      continuesBefore: first < firstDay,
      continuesAfter: last > lastDay,
    }))
    // Longer bars first keep the row compact; ties keep the given order.
    .map((bar, order) => ({ bar, order }))
    .sort(
      (a, b) =>
        a.bar.start - b.bar.start ||
        b.bar.end - b.bar.start - (a.bar.end - a.bar.start) ||
        a.order - b.order,
    );
  /** The last column each lane is taken to. */
  const lanes: number[] = [];
  return sorted.map(({ bar }) => {
    let lane = lanes.findIndex((end) => end < bar.start);
    if (lane === -1) lane = lanes.length;
    lanes[lane] = bar.end;
    return { ...bar, lane };
  });
}
