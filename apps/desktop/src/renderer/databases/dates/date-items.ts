import type {
  DatabaseRow,
  DatabaseViewSettings,
  DateValue,
  Property,
} from '@ariadne/contracts';
import {
  defaultDateBy,
  canDateBy,
  movedDate,
  resizedDate,
  spanOf,
  valueOf,
} from '@ariadne/database';
import type { DatedItem, SpanEdge } from '../../date-views/dated-item.ts';
import { dayName } from '../../tasks/task-calendar.ts';

/*
 * A database's rows as dated items (#910), by the date property the view
 * goes by, and what moving one stores, in words for the notice.
 */

/** The property a calendar or timeline places rows by, if the database has one. */
export function dateProperty(
  settings: DatabaseViewSettings,
  properties: readonly Property[],
): Property | undefined {
  const picked = properties.find(
    (p) => p.id === settings.dateBy && canDateBy(p.type),
  );
  if (picked) return picked;
  const fallback = defaultDateBy(properties);
  return properties.find((p) => p.id === fallback);
}

/** Each row as an item, by `property`, keeping the rows' order. */
export function datedItems(
  rows: readonly DatabaseRow[],
  property: Property,
  icon: (id: string) => string,
): DatedItem[] {
  return rows.map((row) => {
    const span = spanOf(row, property);
    return {
      id: row.id,
      title: row.title || 'Untitled',
      icon: icon(row.id),
      start: span?.start ?? null,
      end: span?.end ?? null,
    };
  });
}

/** A change to a row's date: what to store, and what to say. */
export type DateChange =
  | { kind: 'move'; day: string }
  | { kind: 'resize'; edge: SpanEdge; day: string }
  | { kind: 'clear' };

/**
 * The value `row` takes for `change`, and the words for it; undefined when
 * it changes nothing.
 */
export function changedDate(
  row: DatabaseRow,
  property: Property,
  change: DateChange,
): { value: DateValue | null; words: string } | undefined {
  const before = valueOf(row, property);
  const title = `“${row.title || 'Untitled'}”`;
  if (change.kind === 'clear') {
    if (before === undefined) return undefined;
    return { value: null, words: `${title} has no ${property.name} now.` };
  }
  const value =
    change.kind === 'move'
      ? movedDate(before, change.day)
      : resizedDate(before, change.edge, change.day);
  if (JSON.stringify(value) === JSON.stringify(before)) return undefined;
  const start = dayName(value.start.slice(0, 10));
  const end = value.end ? dayName(value.end.slice(0, 10)) : start;
  const words =
    change.kind === 'resize'
      ? `${title} now ${change.edge === 'start' ? `starts ${start}` : `ends ${end}`}.`
      : `Moved ${title} to ${start}${value.end ? ` to ${end}` : ''}.`;
  return { value, words };
}
