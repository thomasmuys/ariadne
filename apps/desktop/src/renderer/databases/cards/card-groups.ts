import {
  layoutGroups,
  MAX_GROUP_KEYS,
  type DatabaseRow,
  type DatabaseViewSettings,
  type Property,
} from '@ariadne/contracts';
import { canGroupBy, groupRows, type RowGroup } from '@ariadne/database';

/*
 * How a board or list groups the rows it shows (#909): its columns or
 * sections by the view's property, and a board's rows (lanes) by a second
 * one. Lanes all have the same columns, so a card can move across both.
 * Folded groups are kept per property and key, so another grouping keeps
 * its own.
 */

export interface CardGroup extends Omit<RowGroup, 'rows'> {
  rows: readonly DatabaseRow[];
  /** `property:key`, as the view keeps folded groups. */
  fold: string;
  folded: boolean;
}

interface CardLane extends CardGroup {
  /** The lane's columns: the board's, with this lane's rows. */
  columns: CardGroup[];
}

export interface CardGroups {
  /** The property the columns or sections go by; none for one group. */
  by: Property | undefined;
  /** The property the lanes go by, if any. */
  sub: Property | undefined;
  /** The columns or sections, over every row shown. */
  groups: CardGroup[];
  /** A board's lanes, each with the same columns, when it has a `sub`. */
  lanes: CardLane[] | undefined;
  /** Every group's key of `by` in order, hidden empty ones too. */
  keys: string[];
  /** Every lane's key in order, hidden empty ones too. */
  laneKeys: string[];
}

/**
 * The lane of a board without lanes, of a list or gallery, and of a lane's
 * own head: never a group's key, which is `''` for "No …".
 */
export const ONE_LANE = '~';

/** The columns of `lane`: the board's own when it has no lanes. */
export function columnsOf(groups: CardGroups, lane: string): CardGroup[] {
  if (!groups.lanes) return groups.groups;
  return groups.lanes.find((l) => l.key === lane)?.columns ?? [];
}

/** The view's folded-group key for `key` of `property`. */
const foldOf = (property: string, key: string): string => `${property}:${key}`;

/** The property `id` names, if rows can be grouped by it. */
function groupable(
  properties: readonly Property[],
  id: string | null,
): Property | undefined {
  const property = properties.find((p) => p.id === id);
  return property && canGroupBy(property.type) ? property : undefined;
}

function grouped(
  rows: readonly DatabaseRow[],
  property: Property,
  settings: DatabaseViewSettings,
  hideEmpty: boolean,
): CardGroup[] {
  const folded = new Set(settings.folded);
  return groupRows(rows, property, {
    dates: settings.dateGrouping,
    order: settings.groupOrder[property.id] ?? [],
    hideEmpty,
  }).map((group) => {
    const fold = foldOf(property.id, group.key);
    return { ...group, fold, folded: folded.has(fold) };
  });
}

/** The groups and lanes `settings` asks for over `rows`. */
export function cardGroups(
  settings: DatabaseViewSettings,
  properties: readonly Property[],
  rows: readonly DatabaseRow[],
): CardGroups {
  const by = layoutGroups(settings.layout)
    ? groupable(properties, settings.groupBy)
    : undefined;
  if (!by) {
    const all: CardGroup = {
      key: '',
      name: 'All rows',
      rows,
      fold: '',
      folded: false,
    };
    return {
      by: undefined,
      sub: undefined,
      groups: [all],
      lanes: undefined,
      keys: [],
      laneKeys: [],
    };
  }
  const every = grouped(rows, by, settings, false);
  const keys = every.map((g) => g.key);
  const groups = settings.hideEmptyGroups
    ? every.filter((g) => g.rows.length > 0)
    : every;
  const subId = settings.subGroupBy === by.id ? null : settings.subGroupBy;
  const sub =
    settings.layout === 'board' ? groupable(properties, subId) : undefined;
  if (!sub) {
    return { by, sub: undefined, groups, lanes: undefined, keys, laneKeys: [] };
  }
  const everyLane = grouped(rows, sub, settings, false);
  const laneKeys = everyLane.map((lane) => lane.key);
  const shownLanes = settings.hideEmptyGroups
    ? everyLane.filter((lane) => lane.rows.length > 0)
    : everyLane;
  const lanes = shownLanes.map((lane) => {
    const mine = new Map(
      grouped(lane.rows, by, settings, false).map((g) => [g.key, g.rows]),
    );
    const columns = groups.map((g) => ({
      ...g,
      rows: mine.get(g.key) ?? [],
    }));
    return { ...lane, columns };
  });
  return { by, sub, groups, lanes, keys, laneKeys };
}

/** `settings` with group `key` of `property` folded or unfolded. */
export function withFolded(
  settings: DatabaseViewSettings,
  fold: string,
  folded: boolean,
): DatabaseViewSettings {
  const others = settings.folded.filter((f) => f !== fold);
  // The oldest folds give way, so the list stays within what a view keeps.
  const kept = folded ? [...others.slice(1 - MAX_GROUP_KEYS), fold] : others;
  return { ...settings, folded: kept };
}

/**
 * `settings` with group `key` moved to place `to` among `keys`, every
 * group of `property` in the order shown.
 */
export function withGroupAt(
  settings: DatabaseViewSettings,
  property: string,
  keys: readonly string[],
  { key, to }: { key: string; to: number },
): DatabaseViewSettings {
  const others = keys.filter((k) => k !== key);
  const at = Math.max(0, Math.min(to, others.length));
  const order = [...others.slice(0, at), key, ...others.slice(at)].slice(
    0,
    MAX_GROUP_KEYS,
  );
  return {
    ...settings,
    groupOrder: { ...settings.groupOrder, [property]: order },
  };
}
