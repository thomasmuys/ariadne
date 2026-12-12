import { TITLE_FIELD } from '@ariadne/contracts';

/*
 * What a key does on a cell of a database's table (#996), as a pure
 * function: the arrows, Home and End move, J and K go to the next or
 * previous row, Enter edits (or opens the row from its title), Space peeks,
 * F2 edits, Delete takes a value off, Escape leaves the table, and F
 * opens the view's Filter menu (#997). Shift+Space or X selects the row,
 * Shift with Up or Down selects on from it, Ctrl+A every row, Ctrl+Z undoes
 * the last change to selected rows, and Escape clears a selection before it
 * does anything else (#998).
 */

/** Where the keyboard is: a row's place and a column's place, from 0. */
interface CellAt {
  row: number;
  column: number;
}

export type TableKeyAction =
  | { kind: 'move'; to: CellAt }
  | { kind: 'edit' }
  | { kind: 'open' }
  | { kind: 'peek' }
  | { kind: 'clear' }
  | { kind: 'menu' }
  | { kind: 'filter' }
  | { kind: 'leave' }
  | SelectKeyAction;

/** What a key does to the selected rows (#998). */
export type SelectKeyAction =
  /** Selects the row, or unselects it. */
  | { kind: 'select' }
  /** Moves to `to` and selects every row from the last one picked. */
  | { kind: 'selectTo'; to: CellAt }
  | { kind: 'selectAll' }
  | { kind: 'clearSelection' }
  | { kind: 'undo' };

export interface TableKeyContext {
  at: CellAt;
  /** The last row's and the last column's place. */
  last: CellAt;
  /** The column's property id, or `title`. */
  column: string;
  /** Whether the column is a checkbox, which Space ticks. */
  checkbox: boolean;
  /** Whether any row is selected, which Escape clears first. */
  selecting: boolean;
  /** A change to selected rows can be undone. */
  undoable?: boolean;
}

type Key = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
>;

const clamp = (value: number, last: number) =>
  Math.max(0, Math.min(value, last));

type Move = (at: CellAt, last: CellAt, mod: boolean) => CellAt;

const rows =
  (step: number): Move =>
  (at, last) => ({ row: clamp(at.row + step, last.row), column: at.column });
const columns =
  (step: number): Move =>
  (at, last) => ({ row: at.row, column: clamp(at.column + step, last.column) });

/** Keys that move, with or without Ctrl (Cmd on macOS). */
const MOVES: Record<string, Move> = {
  ArrowDown: rows(1),
  ArrowUp: rows(-1),
  ArrowRight: columns(1),
  ArrowLeft: columns(-1),
  PageDown: rows(10),
  PageUp: rows(-10),
  Home: (at, _last, mod) =>
    mod ? { row: 0, column: at.column } : { row: at.row, column: 0 },
  End: (at, last, mod) =>
    mod
      ? { row: last.row, column: at.column }
      : { row: at.row, column: last.column },
};

/** Letters that move, without Ctrl, Alt or Shift. */
const LETTERS: Record<string, Move> = { j: rows(1), k: rows(-1) };

/** Where the arrows, Home, End, J and K go from `at`. */
function moveTo(key: Key, { at, last }: TableKeyContext): CellAt | undefined {
  // Shift with a move is kept for picking rows (#998).
  if (key.shiftKey) return undefined;
  const mod = key.ctrlKey || key.metaKey;
  const move =
    MOVES[key.key] ?? (mod ? undefined : LETTERS[key.key.toLowerCase()]);
  return move?.(at, last, mod);
}

/** What the other keys do. */
type Act = Extract<
  TableKeyAction,
  { kind: 'edit' | 'open' | 'peek' | 'clear' | 'menu' | 'filter' | 'leave' }
>['kind'];

/** What the other keys do, on the title and on a property's value. */
const ON_TITLE: Record<string, Act> = {
  Enter: 'open',
  F2: 'edit',
  ' ': 'peek',
  Escape: 'leave',
  f: 'filter',
  F: 'filter',
};
const ON_VALUE: Record<string, Act> = {
  ...ON_TITLE,
  Enter: 'edit',
  Delete: 'clear',
  Backspace: 'clear',
};

/** Ctrl or Cmd with a letter, on the selected rows. */
const MOD_SELECT: Partial<Record<string, SelectKeyAction>> = {
  a: { kind: 'selectAll' },
  z: { kind: 'undo' },
};

/** Ctrl or Cmd with a letter: Ctrl+A, or Ctrl+Z while a change can be undone. */
function modSelectAction(
  key: Key,
  context: TableKeyContext,
): SelectKeyAction | undefined {
  const action = key.shiftKey ? undefined : MOD_SELECT[key.key.toLowerCase()];
  // Ctrl+Z with nothing here to undo stays the window's.
  return action?.kind === 'undo' && !context.undoable ? undefined : action;
}

/** What a key does to the selected rows, if anything (#998). */
function selectAction(
  key: Key,
  context: TableKeyContext,
): SelectKeyAction | undefined {
  const mod = key.ctrlKey || key.metaKey;
  const letter = key.key.toLowerCase();
  if (key.altKey) return undefined;
  if (mod) return modSelectAction(key, context);
  if ((key.key === ' ' && key.shiftKey) || (letter === 'x' && !key.shiftKey))
    return { kind: 'select' };
  if (key.shiftKey && (key.key === 'ArrowDown' || key.key === 'ArrowUp')) {
    const step = key.key === 'ArrowDown' ? 1 : -1;
    return {
      kind: 'selectTo',
      to: rows(step)(context.at, context.last, false),
    };
  }
  if (key.key === 'Escape' && context.selecting) {
    return { kind: 'clearSelection' };
  }
  return undefined;
}

/** What `key` does on the cell `context` describes, if anything. */
export function tableKeyAction(
  key: Key,
  context: TableKeyContext,
): TableKeyAction | undefined {
  const selecting = selectAction(key, context);
  if (selecting) return selecting;
  const title = context.column === TITLE_FIELD;
  if (key.key === 'ContextMenu' || (key.shiftKey && key.key === 'F10')) {
    return title ? undefined : { kind: 'menu' };
  }
  if (key.altKey) return undefined;
  const to = moveTo(key, context);
  if (to) return { kind: 'move', to };
  if (key.key === ' ' && context.checkbox) return { kind: 'edit' };
  // Ctrl+F and the like belong to the window.
  if ((key.ctrlKey || key.metaKey) && key.key.length === 1) return undefined;
  const kind = (title ? ON_TITLE : ON_VALUE)[key.key];
  return kind ? { kind } : undefined;
}
