import type {
  DatabaseRow,
  DatabaseViewSettings,
  Property,
  PropertyValue,
} from '@ariadne/contracts';
import { canMoveBetween, NO_GROUP, valueForGroup } from '@ariadne/database';
import type { CardRef } from './card.ts';
import type { Dragged, DropTarget } from './card-drag.ts';
import {
  ONE_LANE,
  withGroupAt,
  type CardGroup,
  type CardGroups,
} from './card-groups.ts';

/*
 * What moving cards and groups changes (#909), worked out from the groups
 * shown: the values a card takes in another column or lane, the values a
 * row added to a group starts with, and the order groups take.
 */

/** A value to store: the property, the new value and the one before. */
export type Change = [Property, PropertyValue | null, PropertyValue | null];

/** The columns of `lane`: the board's own when it has no lanes. */
export const columnsOf = (groups: CardGroups, lane: string): CardGroup[] =>
  groups.lanes?.find((l) => l.key === lane)?.columns ?? groups.groups;

/** The changes that put `row`, now at `ref`, in `target`. */
export function changesFor(
  groups: CardGroups,
  row: DatabaseRow,
  ref: CardRef,
  target: DropTarget,
): Change[] {
  const changes: Change[] = [];
  const change = (property: Property | undefined, from: string, to: string) => {
    const value = property && valueForGroup(row, property, from, to);
    if (property && value !== undefined) {
      changes.push([property, value, row.values[property.id] ?? null]);
    }
  };
  change(groups.by, ref.group, target.group);
  if (target.lane !== ref.lane) change(groups.sub, ref.lane, target.lane);
  return changes;
}

/** Where `ref` goes `step` groups (or lanes) away, if there is one. */
export function nudged(
  groups: CardGroups,
  ref: CardRef,
  step: -1 | 1,
  by: 'group' | 'lane',
): DropTarget | undefined {
  const list = by === 'group' ? columnsOf(groups, ref.lane) : groups.lanes;
  const from = by === 'group' ? ref.group : ref.lane;
  const at = list?.findIndex((g) => g.key === from) ?? -1;
  const next = list?.[at + step];
  if (at < 0 || !next) return undefined;
  return by === 'group'
    ? { group: next.key, lane: ref.lane }
    : { group: ref.group, lane: next.key };
}

/** A row with nothing set, to work out a new row's values from. */
const BLANK: DatabaseRow = {
  id: '',
  title: '',
  values: {},
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  createdBy: 'user',
  editedBy: 'user',
};

/** The values a row added to group `group` of lane `lane` starts with. */
export function valuesFor(
  groups: CardGroups,
  group: string,
  lane: string,
): [Property, PropertyValue][] {
  const values: [Property, PropertyValue][] = [];
  const take = (property: Property | undefined, key: string) => {
    const value = property && valueForGroup(BLANK, property, NO_GROUP, key);
    if (property && value !== undefined && value !== null) {
      values.push([property, value]);
    }
  };
  take(groups.by, group);
  if (lane !== ONE_LANE) take(groups.sub, lane);
  return values;
}

/** Whether `dragged` may land in `target`. */
export function accepts(
  groups: CardGroups,
  dragged: Dragged,
  target: DropTarget,
): boolean {
  if (!groups.by) return false;
  if (dragged.kind === 'group') return dragged.lane === target.lane;
  const { ref } = dragged;
  if (ref.group === target.group && ref.lane === target.lane) return false;
  if (
    ref.lane !== target.lane &&
    !(groups.sub && canMoveBetween(groups.sub.type))
  ) {
    return false;
  }
  return canMoveBetween(groups.by.type);
}

/** Whether `group` is one of the board's lanes, rather than a column. */
const isLane = (groups: CardGroups, group: CardGroup): boolean =>
  groups.lanes?.some((lane) => lane.fold === group.fold) === true;

/**
 * The change that moves `group` to place `to` among its own (lanes among
 * lanes), or undefined when it can't go there.
 */
export function groupMoved(
  groups: CardGroups,
  group: CardGroup,
  to: number,
): ((s: DatabaseViewSettings) => DatabaseViewSettings) | undefined {
  const lane = isLane(groups, group);
  const property = lane ? groups.sub : groups.by;
  const keys = lane ? (groups.lanes ?? []).map((l) => l.key) : groups.keys;
  if (!property || !keys.includes(group.key) || to < 0 || to >= keys.length) {
    return undefined;
  }
  return (s) => withGroupAt(s, property.id, keys, { key: group.key, to });
}

/** The place of `group` among its own (lanes among lanes). */
export function placeOf(groups: CardGroups, group: CardGroup): number {
  const keys = isLane(groups, group)
    ? (groups.lanes ?? []).map((l) => l.key)
    : groups.keys;
  return keys.indexOf(group.key);
}

/**
 * The group a focus key is in, and its lane: a head's (`head|lane|key`,
 * a lane's own with lane `''` on a board with lanes) or a card's
 * (`lane|group|row`).
 */
export function groupAt(
  groups: CardGroups,
  key: string,
): { group: CardGroup; lane: string } | undefined {
  const [first = '', second = '', third = ''] = key.split('|');
  const head = first === 'head';
  const [lane, group] = head ? [second, third] : [first, second];
  if (head && groups.lanes && lane === ONE_LANE) {
    const own = groups.lanes.find((l) => l.key === group);
    if (own) return { group: own, lane: ONE_LANE };
  }
  const found = columnsOf(groups, lane).find((g) => g.key === group);
  return found && { group: found, lane };
}

/** The names of the column and lane `target` is, for a notice. */
export function targetName(groups: CardGroups, target: DropTarget): string {
  const column = groups.groups.find((g) => g.key === target.group)?.name;
  const lane = groups.lanes?.find((l) => l.key === target.lane)?.name;
  return [column, lane].filter(Boolean).join(', ');
}
