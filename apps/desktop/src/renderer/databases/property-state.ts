import {
  isEmptyValue,
  type Property,
  type PropertyValue,
  type RowProperties,
} from '@ariadne/contracts';

/*
 * What the property block shows, as pure functions (#933): each property's
 * value, which properties fold away, and changes still on their way laid
 * over what the host last said.
 */

/**
 * A row's value for `property`: the stored one, or for what Ariadne sets
 * itself, the row's times (ISO) and authors. The ID is stored.
 */
export function valueOf(
  property: Property,
  row: RowProperties,
): PropertyValue | undefined {
  switch (property.type) {
    case 'createdTime':
      return row.createdAt;
    case 'editedTime':
      return row.updatedAt;
    case 'createdBy':
      return row.createdBy;
    case 'editedBy':
      return row.editedBy;
    default:
      return row.values[property.id];
  }
}

export interface Shown {
  /** The properties to draw, in order. */
  shown: Property[];
  /** How many empty properties fold away while empty ones are hidden. */
  folded: number;
}

/**
 * The properties to draw: every one with a value, and the empty ones only
 * when `showEmpty`, or when in `keep` (just added or just cleared, so they
 * don't vanish under the keyboard).
 */
export function shownProperties(
  row: RowProperties,
  showEmpty: boolean,
  keep: ReadonlySet<string>,
): Shown {
  const shown: Property[] = [];
  let folded = 0;
  for (const property of row.properties) {
    const kept = keep.has(property.id);
    const empty = isEmptyValue(valueOf(property, row));
    if (empty && !kept) folded += 1;
    if (!empty || showEmpty || kept) shown.push(property);
  }
  return { shown, folded };
}

/** Values still being sent, by property id; null takes a value off. */
export type Pending = ReadonlyMap<string, PropertyValue | null>;

/** `row` with the values still on their way laid over it. */
export function withPending(
  row: RowProperties,
  pending: Pending,
): RowProperties {
  if (pending.size === 0) return row;
  const values = { ...row.values };
  for (const [id, value] of pending) {
    if (value === null) delete values[id];
    else values[id] = value;
  }
  return { ...row, values };
}

/** "Show 3 empty properties", "Hide empty properties". */
export function foldLabel(folded: number, showEmpty: boolean): string {
  if (showEmpty) return 'Hide empty properties';
  return folded === 1
    ? 'Show 1 empty property'
    : `Show ${folded.toLocaleString()} empty properties`;
}

/** What a key on a value does. */
export type KeyAction =
  | { kind: 'move'; to: number }
  | { kind: 'leave' }
  | { kind: 'clear' }
  | { kind: 'edit'; typed?: string };

const MOVES: Record<string, (at: number, last: number) => number> = {
  ArrowDown: (at, last) => Math.min(at + 1, last),
  ArrowUp: (at) => Math.max(at - 1, 0),
  Home: () => 0,
  End: (_at, last) => last,
};

/** Types typed in a field in place, where a letter starts the edit. */
export const TYPED: ReadonlySet<Property['type']> = new Set([
  'text',
  'number',
  'url',
  'email',
  'phone',
]);

/**
 * What `key` does on the value at `at` of `last + 1`: move, leave the
 * block, take the value off, or edit it (with the letter typed, for text).
 */
export function keyAction(
  key: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>,
  { at, last, type }: { at: number; last: number; type: Property['type'] },
): KeyAction | undefined {
  const move = MOVES[key.key];
  if (move) return { kind: 'move', to: move(at, last) };
  if (key.key === 'Escape') return { kind: 'leave' };
  if (key.key === 'Delete' || key.key === 'Backspace') return { kind: 'clear' };
  if (key.key === 'F2') return { kind: 'edit' };
  const letter =
    key.key.length === 1 &&
    key.key !== ' ' &&
    !key.ctrlKey &&
    !key.metaKey &&
    !key.altKey;
  return letter && TYPED.has(type)
    ? { kind: 'edit', typed: key.key }
    : undefined;
}
