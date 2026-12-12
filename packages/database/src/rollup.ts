import {
  MAX_PROPERTY_TEXT,
  type DatabaseRow,
  type PropertyValue,
  type RollupFunction,
  type RollupResult,
} from '@ariadne/contracts';
import { calculate, calculationsFor } from './calculate.ts';
import { valueOf, type Field } from './fields.ts';
import { kindOf } from './operators.ts';

/*
 * Rollups (#1140): a property that sums up what the rows a relation links
 * hold, with the same calculations a column's footer makes. The host works
 * each row's rollup out when it reads rows; views then filter, sort and
 * total it as the number, date or words it comes to.
 */

/**
 * Types a rollup can't read: what links, rollups and formulas (#913) hold
 * needs another lookup, and a page's edited time and author change with every edit to
 * its text, which tells no rollup to read again.
 */
const UNREAD = new Set<Field['type']>([
  'relation',
  'rollup',
  'formula',
  'editedTime',
  'editedBy',
]);

/**
 * The functions a rollup over `target` (a property of the related rows,
 * or their title) offers, in the order a menu lists them: none for a
 * relation or another rollup.
 */
export function rollupFunctionsFor(target: Field): readonly RollupFunction[] {
  if (UNREAD.has(target.type)) return [];
  const sums = calculationsFor(target.type);
  const counted: RollupFunction[] = ['show', 'count', 'filled'];
  if (kindOf(target.type) === 'checkbox')
    return [...counted, 'percent_checked'];
  // An ID's least and greatest mean something, its sum not.
  const numeric = ['sum', 'average', 'min', 'max', 'range'] as const;
  return [...counted, ...numeric.filter((f) => sums.includes(f))];
}

/**
 * Whether a rollup can read `property` of the related rows at all, by its
 * stored type: a rollup over a rollup reads as a number or words through
 * `asRead`, but its values are never worked out on the related rows.
 */
export const canBeRolledUp = (property: Pick<Field, 'type'>): boolean =>
  !UNREAD.has(property.type);

/** Whether a rollup can read `target` with `fn`. */
export const canRollUp = (target: Field, fn: RollupFunction): boolean =>
  rollupFunctionsFor(target).includes(fn);

/** What a rollup's values are, from its function and related property. */
export function rollupResult(target: Field, fn: RollupFunction): RollupResult {
  switch (fn) {
    case 'show':
      return { type: 'text' };
    case 'count':
    case 'filled':
      return { type: 'number' };
    case 'percent_checked':
      return { type: 'number', numberFormat: 'percent' };
    default:
      break;
  }
  if (kindOf(target.type) === 'date') {
    // The earliest or latest day; a range is a number of days.
    return fn === 'range' ? { type: 'number' } : { type: 'date' };
  }
  // A sum of prices is in euros too; an ID's least and greatest are plain.
  if (target.type !== 'number') return { type: 'number' };
  const { numberFormat, currency } = target.options;
  const format = numberFormat === 'progress' ? 'percent' : numberFormat;
  return {
    type: 'number',
    ...(format ? { numberFormat: format } : {}),
    ...(currency ? { currency } : {}),
  };
}

/** `text` cut to what a value can hold, ending in an ellipsis when cut. */
function capped(text: string): string {
  return text.length <= MAX_PROPERTY_TEXT
    ? text
    : `${text.slice(0, MAX_PROPERTY_TEXT - 1)}…`;
}

/**
 * Rows' values of `target`, rolled up with `fn`: a number, a date, or the
 * values in words (`words` names one value) joined by commas. Undefined
 * when there is nothing to show, such as the sum of rows with no number.
 */
export function rollUp(
  rows: readonly DatabaseRow[],
  target: Field,
  fn: RollupFunction,
  words: (value: PropertyValue) => string,
): PropertyValue | undefined {
  if (!canRollUp(target, fn)) return undefined;
  if (fn === 'show') {
    const shown = rows.flatMap((row) => {
      const value = valueOf(row, target);
      const text = value === undefined ? '' : words(value);
      return text === '' ? [] : [text];
    });
    return shown.length > 0 ? capped(shown.join(', ')) : undefined;
  }
  // A tick counts when ticked; Ariadne's own values are never empty.
  const sums = calculationsFor(target.type);
  const counted = kindOf(target.type) === 'checkbox' ? 'checked' : 'count';
  const calculation = fn === 'filled' && !sums.includes(fn) ? counted : fn;
  const { value } = calculate(rows, target, calculation);
  if (value === null) return undefined;
  if (typeof value === 'number') return value;
  return { start: value };
}
