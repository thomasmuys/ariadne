import {
  MAX_PROPERTY_CHOICES,
  MAX_PROPERTY_TEXT,
  type CsvType,
  type Property,
} from '@ariadne/contracts';
import type { InputValue } from '../row-input.ts';
import { inputValue, tickFrom } from '../row-input.ts';

/*
 * What type a CSV column's values suggest (#914), and each value as the
 * words a property of that type takes. A guess is only a start: the user
 * picks the types before the import.
 */

/** Most different values a column guessed as options holds. */
const MAX_GUESSED_CHOICES = Math.min(MAX_PROPERTY_CHOICES, 20);

/** Longest option name a select keeps (as the app's option names). */
const MAX_CHOICE_NAME = 40;

/** A number as a program writes it: digits, a point, an exponent. */
const PLAIN_NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;

/** Digits after a leading zero: a code (01234), not a number. */
const LEADING_ZERO = /^[-+]?0\d/;

/** An option's name as a property keeps it: at most its longest. */
const choiceName = (name: string) => name.slice(0, MAX_CHOICE_NAME).trimEnd();

/** A web address as written: a scheme or www, then no spaces. */
const LINK = /^(?:https?:\/\/|www\.)\S+$/i;

/** A stand-in property of `type`, to try values on. */
const stub = (type: CsvType): Property => ({
  id: '00000000-0000-4000-8000-000000000000',
  databaseId: '00000000-0000-4000-8000-000000000000',
  name: 'Column',
  type,
  options: {},
});

/** A multi-select cell's option names: split on commas. */
const namesIn = (cell: string): string[] =>
  cell
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');

/**
 * `cell` as the words a `type` property takes, or undefined when it
 * doesn't fit; null for an empty cell.
 */
export function cellInput(type: CsvType, cell: string): InputValue | undefined {
  const words = cell.trim();
  if (words === '') return null;
  if (type === 'checkbox') return tickFrom(words);
  if (type === 'select') return choiceName(words);
  if (type === 'multiSelect') return [...namesIn(words).map(choiceName)];
  // A plain number as written: 1.234 is one point two three four, not
  // the 1234 a European grouping would read.
  if (type === 'number' && PLAIN_NUMBER.test(words)) return Number(words);
  // Long text is kept as far as a property holds it.
  const kept =
    type === 'number' || type === 'date'
      ? words
      : words.slice(0, MAX_PROPERTY_TEXT);
  try {
    inputValue(stub(type), kept);
    return kept;
  } catch {
    // Not a value of this type: the cell is left empty.
    return undefined;
  }
}

const fitsAll = (type: CsvType, cells: readonly string[]) =>
  cells.every((cell) => cellInput(type, cell) !== undefined);

/**
 * Whether `cells` read as options: the same few names coming back, each
 * at least twice on average.
 */
function repeats(cells: readonly string[], split: boolean): boolean {
  const names = cells.flatMap((cell) =>
    split ? namesIn(cell) : [cell.trim()],
  );
  const distinct = new Set(names.map((name) => name.toLocaleLowerCase())).size;
  return distinct <= MAX_GUESSED_CHOICES && distinct * 2 <= names.length;
}

/** The type a column's values suggest. */
export function guessType(column: readonly string[]): CsvType {
  const cells = column.filter((cell) => cell.trim() !== '');
  if (cells.length === 0) return 'text';
  if (
    !cells.some((cell) => LEADING_ZERO.test(cell.trim())) &&
    fitsAll('number', cells)
  ) {
    return 'number';
  }
  if (fitsAll('checkbox', cells)) return 'checkbox';
  for (const type of ['date', 'email'] as const) {
    if (fitsAll(type, cells)) return type;
  }
  // A URL property takes any words (it adds https://): only links count.
  if (cells.every((cell) => LINK.test(cell.trim()))) return 'url';
  // Options when the same few words come back; more than one per row
  // when they come with commas between.
  if (
    cells.some((cell) => cell.includes(',')) &&
    fitsAll('multiSelect', cells)
  ) {
    return repeats(cells, true) ? 'multiSelect' : 'text';
  }
  return fitsAll('select', cells) && repeats(cells, false) ? 'select' : 'text';
}
