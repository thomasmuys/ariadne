import {
  formatNumber,
  isSetByAriadne,
  type Calculation,
  type DatabaseRow,
  type PropertyType,
  type PropertyValue,
} from '@ariadne/contracts';
import { localDay } from './dates.ts';
import { valueOf, type Field } from './fields.ts';
import { kindOf } from './operators.ts';

/*
 * Calculations for a column's footer (#995), over the rows a view shows.
 * Percents are of all those rows; sums, averages and the rest are of the
 * rows that hold a number (or a date), and blank when none does.
 */

/** A calculation's answer: its number or date, and how it reads. */
export interface CalculationResult {
  /** A number, a day (`2026-12-31`, or with a time) or null for none. */
  value: number | string | null;
  text: string;
}

const COUNTS: Calculation[] = [
  'count',
  'empty',
  'filled',
  'percent_empty',
  'percent_filled',
  'unique',
];
const NUMBERS: Calculation[] = [
  'sum',
  'average',
  'median',
  'min',
  'max',
  'range',
];

/** The calculations a column of `type` offers, in the order a menu lists them. */
export function calculationsFor(type: PropertyType): readonly Calculation[] {
  const kind = kindOf(type);
  if (kind === 'checkbox') {
    return ['count', 'checked', 'unchecked', 'percent_checked'];
  }
  // Ariadne's own types are never empty.
  const counts = isSetByAriadne(type)
    ? COUNTS.filter((c) => c === 'count' || c === 'unique')
    : COUNTS;
  // An ID is a row's number: its least and greatest mean something, its sum not.
  if (type === 'id') return [...counts, 'min', 'max'];
  if (kind === 'number') return [...counts, ...NUMBERS];
  if (kind === 'date') return [...counts, 'min', 'max', 'range'];
  return counts;
}

const NONE: CalculationResult = { value: null, text: '' };

interface Locale {
  /** The locale numbers are written in; the computer's when left out. */
  locale?: string | undefined;
}

const count = (value: number, { locale }: Locale): CalculationResult => ({
  value,
  text: value.toLocaleString(locale),
});

function percent(
  part: number,
  whole: number,
  { locale }: Locale,
): CalculationResult {
  if (whole === 0) return NONE;
  const value = (part / whole) * 100;
  const text = `${value.toLocaleString(locale, { maximumFractionDigits: 1 })}%`;
  return { value, text };
}

/**
 * How many distinct values there are, words in any case as filters read
 * them; a multi-select counts each option.
 */
function uniqueCount(values: PropertyValue[]): number {
  const seen = new Set<string>();
  for (const value of values) {
    for (const one of Array.isArray(value) ? value : [value]) {
      seen.add(
        typeof one === 'string'
          ? one.trim().toLocaleLowerCase()
          : JSON.stringify(one),
      );
    }
  }
  return seen.size;
}

function median(sorted: readonly number[]): number {
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle] ?? 0;
  return sorted.length % 2 === 1
    ? high
    : ((sorted[middle - 1] ?? 0) + high) / 2;
}

/** Rounds what a division made to two places, so 10/3 reads 3.33. */
const twoPlaces = (value: number) => Math.round(value * 100) / 100;

function numberResult(
  values: readonly number[],
  calculation: Calculation,
  field: Field,
  locale: Locale,
): CalculationResult {
  if (values.length === 0) return NONE;
  const sorted = [...values].sort((a, b) => a - b);
  const min = sorted[0] ?? 0;
  const max = sorted.at(-1) ?? 0;
  const sum = values.reduce((total, value) => total + value, 0);
  const answers: Partial<Record<Calculation, number>> = {
    sum,
    average: twoPlaces(sum / values.length),
    median: twoPlaces(median(sorted)),
    min,
    max,
    range: max - min,
  };
  const value = answers[calculation];
  if (value === undefined) return NONE;
  // An ID's number reads plain; other numbers as their property shows them.
  const options = field.type === 'id' ? {} : field.options;
  return { value, text: formatNumber(value, options, locale.locale) };
}

const DAY_MS = 86_400_000;

function dateResult(
  values: readonly PropertyValue[],
  calculation: Calculation,
  field: Field,
): CalculationResult {
  // A date's start to its end; a created or edited time's own moment.
  const times = values.flatMap((value) =>
    typeof value === 'object' && !Array.isArray(value)
      ? [value.start, value.end ?? value.start]
      : typeof value === 'string'
        ? [value]
        : [],
  );
  if (times.length === 0) return NONE;
  const sorted = times.toSorted();
  const first = sorted[0] ?? '';
  const last = sorted.at(-1) ?? '';
  const read = (at: string) =>
    field.type === 'date' ? at.replace('T', ' ') : localDay(at);
  const day = (at: string) =>
    field.type === 'date' ? at.slice(0, 10) : localDay(at);
  if (calculation === 'min') return { value: first, text: read(first) };
  if (calculation === 'max') return { value: last, text: read(last) };
  if (calculation !== 'range') return NONE;
  const days = Math.round(
    (Date.parse(day(last)) - Date.parse(day(first))) / DAY_MS,
  );
  return { value: days, text: `${days} ${days === 1 ? 'day' : 'days'}` };
}

/**
 * `calculation` over `field` of `rows`, or a blank answer when the field's
 * type has no such calculation or no row holds what it needs.
 */
export function calculate(
  rows: readonly DatabaseRow[],
  field: Field,
  calculation: Calculation,
  locale: Locale = {},
): CalculationResult {
  if (!calculationsFor(field.type).includes(calculation)) return NONE;
  const values = rows.flatMap((row) => {
    const value = valueOf(row, field);
    return value === undefined ? [] : [value];
  });
  const total = rows.length;
  const filled = values.length;
  switch (calculation) {
    case 'count':
      return count(total, locale);
    case 'empty':
    case 'unchecked':
      return count(total - filled, locale);
    case 'filled':
    case 'checked':
      return count(filled, locale);
    case 'percent_empty':
      return percent(total - filled, total, locale);
    case 'percent_filled':
    case 'percent_checked':
      return percent(filled, total, locale);
    case 'unique':
      return count(uniqueCount(values), locale);
    default:
      return kindOf(field.type) === 'date'
        ? dateResult(values, calculation, field)
        : numberResult(
            values.filter((value) => typeof value === 'number'),
            calculation,
            field,
            locale,
          );
  }
}
