import {
  hasChoices,
  PageVersionAuthor,
  ROW_AUTHOR_NAMES,
  type DatabaseRow,
  type DateGrouping,
  type LabelColor,
  type Property,
  type PropertyType,
  type PropertyValue,
  type StatusGroup,
} from '@ariadne/contracts';
import { daysOf, shiftDay } from './dates.ts';
import { valueOf } from './fields.ts';

/*
 * Rows in groups (#909): a board's columns and a list's sections, by a
 * select, multi-select, status, checkbox, date or person property. Each
 * group has a key that stays the same while its rows change (an option's
 * id, a day, `true`); `''` is the group of rows with nothing set. Moving a
 * row to another group gives it the value that group stands for.
 */

/** The group of rows that hold nothing in the property. */
export const NO_GROUP = '';

const GROUPABLE: ReadonlySet<PropertyType> = new Set([
  'select',
  'multiSelect',
  'status',
  'checkbox',
  'date',
  'createdTime',
  'editedTime',
  'createdBy',
  'editedBy',
]);

/** Whether rows can be grouped by a property of `type`. */
export const canGroupBy = (type: PropertyType): boolean => GROUPABLE.has(type);

/** Whether a row can move between groups of a property of `type`. */
export const canMoveBetween = (type: PropertyType): boolean =>
  hasChoices(type) || type === 'checkbox' || type === 'date';

type Grouped = Pick<Property, 'id' | 'name' | 'type' | 'options'>;

export interface RowGroup {
  key: string;
  /** The group's name in the app: an option's, a month's, "No Status". */
  name: string;
  /** Whether it is an option's, shown as its pill with its colour. */
  choice?: boolean | undefined;
  color?: LabelColor | undefined;
  status?: StatusGroup | undefined;
  rows: DatabaseRow[];
}

export interface GroupOptions {
  /** How dates go together. */
  dates: DateGrouping;
  /** Keys in the order the view keeps; groups not listed follow. */
  order?: readonly string[];
  /** Leaves out groups that hold no rows. */
  hideEmpty?: boolean;
}

/** The first day of the day, week (from Monday), month or year of `day`. */
function startOf(day: string, by: DateGrouping): string {
  switch (by) {
    case 'day':
      return day;
    case 'week': {
      const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
      const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
      return shiftDay(day, { days: -weekday });
    }
    case 'month':
      return `${day.slice(0, 7)}-01`;
    case 'year':
      return `${day.slice(0, 4)}-01-01`;
  }
}

const NAMES: Record<DateGrouping, Intl.DateTimeFormatOptions> = {
  day: { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' },
  week: { day: 'numeric', month: 'short', year: 'numeric' },
  month: { month: 'long', year: 'numeric' },
  year: { year: 'numeric' },
};

/** A date group's name: "December 2026", "Week of 7 Dec 2026". */
function dateName(key: string, by: DateGrouping): string {
  const [y = 0, m = 1, d = 1] = key.split('-').map(Number);
  const words = new Intl.DateTimeFormat(undefined, {
    ...NAMES[by],
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
  return by === 'week' ? `Week of ${words}` : words;
}

/** The keys of the groups `row` belongs in: one, or a multi-select's each. */
export function groupKeysOf(
  row: DatabaseRow,
  property: Grouped,
  dates: DateGrouping,
): string[] {
  const value = valueOf(row, property);
  if (property.type === 'checkbox') return [String(value === true)];
  if (value === undefined) return [NO_GROUP];
  if (Array.isArray(value)) return value.length > 0 ? value : [NO_GROUP];
  if (typeof value === 'string' && !property.type.endsWith('Time')) {
    return [value];
  }
  const days = daysOf(value);
  return days ? [startOf(days[0], dates)] : [NO_GROUP];
}

/** The groups a property always has, empty or not, in their own order. */
function fixedGroups(property: Grouped): Omit<RowGroup, 'rows'>[] {
  const none = { key: NO_GROUP, name: `No ${property.name}` };
  if (property.type === 'checkbox') {
    return [
      { key: 'false', name: 'Not ticked' },
      { key: 'true', name: 'Ticked' },
    ];
  }
  if (hasChoices(property.type)) {
    const choices = (property.options.choices ?? []).map((choice) => ({
      key: choice.id,
      name: choice.name,
      choice: true,
      color: choice.color,
      status: choice.group,
    }));
    return [none, ...choices];
  }
  return [];
}

/** A group only its rows make: a day, a person. */
function madeGroup(key: string, property: Grouped, dates: DateGrouping) {
  if (key === NO_GROUP) return { key, name: `No ${property.name}` };
  const author = PageVersionAuthor.safeParse(key);
  if (property.type.endsWith('By') && author.success) {
    return { key, name: ROW_AUTHOR_NAMES[author.data] };
  }
  return { key, name: dateName(key, dates) };
}

/** Days go in order, people in the app's, and nothing set comes last. */
function madeOrder(a: string, b: string): number {
  if (a === NO_GROUP || b === NO_GROUP) return a === NO_GROUP ? 1 : -1;
  const authors: readonly string[] = PageVersionAuthor.options;
  if (authors.includes(a) && authors.includes(b)) {
    return authors.indexOf(a) - authors.indexOf(b);
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `groups` with the keys in `order` first, in that order. */
function ordered<G extends { key: string }>(
  groups: G[],
  order: readonly string[],
): G[] {
  if (order.length === 0) return groups;
  const place = new Map(order.map((key, at) => [key, at]));
  const listed = groups.filter((g) => place.has(g.key));
  listed.sort((a, b) => (place.get(a.key) ?? 0) - (place.get(b.key) ?? 0));
  return [...listed, ...groups.filter((g) => !place.has(g.key))];
}

/** The property a board groups by when none is picked: a status, or the first that can. */
export function defaultGroupBy(
  properties: readonly { id: string; type: PropertyType }[],
): string | null {
  const groupable = properties.filter((p) => canGroupBy(p.type));
  return (
    (groupable.find((p) => p.type === 'status') ?? groupable[0])?.id ?? null
  );
}

/**
 * `rows` in groups by `property`, each keeping the rows' order. Options and
 * the two sides of a checkbox are groups even when empty, so a row can be
 * moved there; dates and people only when a row has them.
 */
export function groupRows(
  rows: readonly DatabaseRow[],
  property: Grouped,
  options: GroupOptions,
): RowGroup[] {
  const byKey = new Map<string, DatabaseRow[]>();
  for (const row of rows) {
    for (const key of groupKeysOf(row, property, options.dates)) {
      const list = byKey.get(key);
      if (list) list.push(row);
      else byKey.set(key, [row]);
    }
  }
  const fixed = fixedGroups(property);
  const known = new Set(fixed.map((g) => g.key));
  const made = [...byKey.keys()]
    .filter((key) => !known.has(key))
    .sort(madeOrder)
    .map((key) => madeGroup(key, property, options.dates));
  const groups = [...fixed, ...made].map((group) => ({
    ...group,
    rows: byKey.get(group.key) ?? [],
  }));
  const shown = options.hideEmpty
    ? groups.filter((group) => group.rows.length > 0)
    : groups;
  return ordered(shown, options.order ?? []);
}

/** A date moved to start on `day`, its end and time of day kept with it. */
function movedDate(value: PropertyValue | undefined, day: string) {
  if (typeof value !== 'object' || Array.isArray(value)) return { start: day };
  const [from = day, time] = value.start.split('T');
  const at = (d: string, t: string | undefined) => (t ? `${d}T${t}` : d);
  if (value.end === undefined) return { start: at(day, time) };
  const [end = from, endTime] = value.end.split('T');
  const [y1 = 0, m1 = 1, d1 = 1] = from.split('-').map(Number);
  const [y2 = 0, m2 = 1, d2 = 1] = end.split('-').map(Number);
  const length = (Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 864e5;
  return {
    start: at(day, time),
    end: at(shiftDay(day, { days: length }), endTime),
  };
}

/**
 * The value `row` takes when moved from group `from` to group `to` of
 * `property`: null to clear it, undefined when it can't move there.
 */
export function valueForGroup(
  row: DatabaseRow,
  property: Grouped,
  from: string,
  to: string,
): PropertyValue | null | undefined {
  if (!canMoveBetween(property.type) || from === to) return undefined;
  const value = valueOf(row, property);
  if (property.type === 'checkbox') return to === 'true';
  if (property.type === 'multiSelect') {
    const now = Array.isArray(value) ? value : [];
    const kept = now.filter((id) => id !== from);
    const next = to === NO_GROUP || kept.includes(to) ? kept : [...kept, to];
    return next.length > 0 ? next : null;
  }
  if (to === NO_GROUP) return null;
  if (property.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) return undefined;
    return movedDate(value, to);
  }
  return to;
}
