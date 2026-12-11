import {
  MAX_FILTER_ITEMS,
  TITLE_FIELD,
  type DatabaseFilter,
  type FilterCondition,
  type FilterJoin,
  type Property,
} from '@ariadne/contracts';
import { fieldOf } from '@ariadne/database';
import { conditionOn } from './filter-words.ts';

/*
 * Changes the Filter menu makes to a view's filter (#997), as pure
 * functions: each answers with a new filter and leaves the old one be.
 */

/** Where a condition sits: its item, and its place in a group. */
export interface Place {
  item: number;
  condition?: number;
}

/** `filter` with the condition at `place` replaced, or taken out. */
export function withCondition(
  filter: DatabaseFilter,
  place: Place,
  next: FilterCondition | undefined,
): DatabaseFilter {
  const items = filter.items.flatMap((item, at) => {
    if (at !== place.item) return [item];
    if (place.condition === undefined || !('conditions' in item)) {
      return next ? [next] : [];
    }
    const conditions = item.conditions.flatMap((c, i) =>
      i === place.condition ? (next ? [next] : []) : [c],
    );
    // A group whose last condition goes, goes too.
    return conditions.length > 0 ? [{ ...item, conditions }] : [];
  });
  return { ...filter, items };
}

/** A condition on the title: where a new filter starts. */
const onTitle = (properties: readonly Property[]) => {
  const title = fieldOf(properties, TITLE_FIELD);
  return title && conditionOn(title);
};

/** `filter` with a new condition, or a group of one, at the end. */
export function withNewItem(
  filter: DatabaseFilter,
  properties: readonly Property[],
  group: boolean,
): DatabaseFilter {
  const condition = onTitle(properties);
  if (!condition || filter.items.length >= MAX_FILTER_ITEMS) return filter;
  const item = group
    ? { join: 'and' as const, conditions: [condition] }
    : condition;
  return { ...filter, items: [...filter.items, item] };
}

/** `filter` with a new condition at the end of the group at `at`. */
export function withNewInGroup(
  filter: DatabaseFilter,
  properties: readonly Property[],
  at: number,
): DatabaseFilter {
  const group = filter.items[at];
  const condition = onTitle(properties);
  if (!group || !('conditions' in group) || !condition) return filter;
  if (group.conditions.length >= MAX_FILTER_ITEMS) return filter;
  const items = filter.items.map((item, i) =>
    i === at
      ? { ...group, conditions: [...group.conditions, condition] }
      : item,
  );
  return { ...filter, items };
}

/** `filter` joined by `join`, or its group at `group` joined so. */
export function withJoin(
  filter: DatabaseFilter,
  join: FilterJoin,
  group?: number,
): DatabaseFilter {
  if (group === undefined) return { ...filter, join };
  const items = filter.items.map((item, i) =>
    i === group && 'conditions' in item ? { ...item, join } : item,
  );
  return { ...filter, items };
}
