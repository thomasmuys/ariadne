/*
 * What the calendar and timeline (#910) draw, whatever the items are:
 * database rows now, tasks later. An item has a span of days, or none; the
 * views say what the user did with it through `DateViewHooks`, and the
 * caller stores it, with its Undo.
 */

/** One thing placed in time. */
export interface DatedItem {
  id: string;
  /** Its title as shown, never empty: "Untitled" for none. */
  title: string;
  /** An emoji before the title, or ''. */
  icon: string;
  /** The first and last day it covers, `YYYY-MM-DD`; null when it has none. */
  start: string | null;
  end: string | null;
}

/** An item with its days. */
export type PlacedItem = DatedItem & { start: string; end: string };

export const isPlaced = (item: DatedItem): item is PlacedItem =>
  item.start !== null && item.end !== null;

/** Which end of an item's span a drag or key moves. */
export type SpanEdge = 'start' | 'end';

export interface DateViewHooks {
  /** A click or Enter: opens the item. */
  open(id: string): void;
  /**
   * Any other key on an item, after the view's own (arrows, Alt and an
   * arrow): returns true when it handled the key.
   */
  key(id: string, event: KeyboardEvent): boolean;
  /**
   * Moves item `id` to start on `day`, keeping its length; `byKey` when a
   * key or field did it, so the keyboard follows the item.
   */
  move(id: string, day: string, byKey: boolean): void;
  /** Moves one end of item `id`'s span to `day`. */
  resize(id: string, edge: SpanEdge, day: string, byKey: boolean): void;
  /** Takes item `id`'s date off. */
  clear(id: string): void;
}

/** What the calendar and the timeline share while they draw. */
export interface DateLook {
  /** Whether items can be moved, by drag or key. */
  movable: boolean;
  /** Today, `YYYY-MM-DD`. */
  today: string;
  /** The id of the line that says how to move items, for their description. */
  hint: string;
}

/** An item's days in words, each day as `format` names it. */
export function spanWords(
  item: Pick<DatedItem, 'start' | 'end'>,
  format: (day: string) => string,
): string {
  if (item.start === null) return 'no date';
  if (item.end === null || item.end === item.start) return format(item.start);
  return `${format(item.start)} to ${format(item.end)}`;
}

/** A day in short: "18 Dec". */
export const shortDay = (day: string): string =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

/* Focus keys, the same across redraws, so the keyboard finds its place. */

/** An item's key on a calendar's `day`: one per day it covers. */
export const calendarKey = (day: string, id: string): string =>
  `cal|${day}|${id}`;

/** A timeline row's key, on its name. */
export const timelineKey = (id: string): string => `tl|${id}`;

/** An undated item's key, in the No date list. */
export const undatedKey = (id: string): string => `nd|${id}`;
