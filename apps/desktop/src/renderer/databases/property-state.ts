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

/** What the block keeps between draws. */
export interface BlockState {
  connected: boolean;
  showEmpty: boolean;
  /** Properties shown though empty: just added or just cleared. */
  keep: Set<string>;
  /** The property whose value holds the tab stop. */
  roving?: string | undefined;
  /** A redraw waited for a field or popover on a value. */
  held: boolean;
  /** A property is being dragged by its name. */
  dragging: boolean;
  /**
   * The keyboard was last in the block (or a menu or the palette opened
   * from it), so Ctrl+K's property commands act on the tab stop's property.
   */
  active: boolean;
}
/** A block's state before it shows any row. */
export const freshState = (): BlockState => ({
  connected: true,
  showEmpty: false,
  keep: new Set(),
  held: false,
  dragging: false,
  active: false,
});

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
  | { kind: 'menu' }
  | { kind: 'reorder'; step: -1 | 1 }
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

/** Keys that act on the property itself: its menu, or a move. */
function propertyKey(
  key: Pick<KeyboardEvent, 'key' | 'altKey' | 'shiftKey'>,
): KeyAction | undefined {
  if (key.altKey && (key.key === 'ArrowUp' || key.key === 'ArrowDown')) {
    return { kind: 'reorder', step: key.key === 'ArrowUp' ? -1 : 1 };
  }
  if (key.key === 'ContextMenu' || (key.shiftKey && key.key === 'F10')) {
    return { kind: 'menu' };
  }
  return undefined;
}

/**
 * What `key` does on the value at `at` of `last + 1`: move, leave the
 * block, take the value off, open the property's menu (Shift+F10), move the
 * property (Alt+Up, Alt+Down), or edit it (with the letter typed, for text).
 */
export function keyAction(
  key: Pick<
    KeyboardEvent,
    'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
  >,
  { at, last, type }: { at: number; last: number; type: Property['type'] },
): KeyAction | undefined {
  const onProperty = propertyKey(key);
  if (onProperty) return onProperty;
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

/**
 * Where property `id` goes when it moves `step` past the shown property
 * next to it, as a place among all of `all` (empty ones fold away, so the
 * neighbour on screen may not be the next in the list); undefined at an end.
 */
export function reorderTarget(
  all: readonly string[],
  shown: readonly string[],
  id: string,
  step: -1 | 1,
): number | undefined {
  const neighbour = shown[shown.indexOf(id) + step];
  if (neighbour === undefined || !shown.includes(id)) return undefined;
  return all.indexOf(neighbour);
}

/**
 * Where a property dragged from place `from` lands when dropped before or
 * after the property at place `at`, as a place once it left its own.
 */
export function dropTarget(from: number, at: number, after: boolean): number {
  const to = after ? at + 1 : at;
  return from < to ? to - 1 : to;
}
