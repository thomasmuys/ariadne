import {
  addToDate,
  asText,
  bounded,
  DATE_UNITS,
  dateFrom,
  isDate,
  localMoment,
  partOf,
  rangeOf,
  unitsBetween,
  type DateUnit,
  type FormulaType,
  type FormulaValue,
} from './values.ts';

/*
 * The functions a formula can call (#913), with what each takes and gives,
 * so a formula is checked before it runs and the editor can offer them.
 * `if`, `and` and `or` read their parts only as needed, so they run in
 * `compile.ts`; the rest are plain functions of their parts' values.
 */

type FunctionGroup = 'Logic' | 'Numbers' | 'Text' | 'Dates';

/** What one part of a call takes: some types, or anything. */
type Param = readonly FormulaType[] | 'any';

/** What a function needs from the formula's run: the moment it reads. */
export interface RunContext {
  /** Now on this computer, as `2026-12-31T14:30`. */
  now: string;
}

export interface FormulaFunction {
  /** Its name as written: `dateAdd`. */
  name: string;
  /** How it is called: `dateAdd(date, amount, unit)`. */
  usage: string;
  /** What it does, in one plain sentence. */
  help: string;
  group: FunctionGroup;
  params: readonly Param[];
  /** Fewest parts it takes; `params.length` when left out. */
  min?: number;
  /** Whether its last part may repeat: `max(1, 2, 3)`. */
  repeats?: boolean;
  /** What it gives; `same` gives the type of its second part (`if`). */
  returns: FormulaType | 'same';
  run?: (args: FormulaValue[], context: RunContext) => FormulaValue;
}

const NUMBER: Param = ['number'];
const TEXT: Param = ['text'];
const DATE: Param = ['date'];
const TICK: Param = ['checkbox'];

/** A finite number, or nothing for NaN and the infinities. */
const finite = (value: number): number | null =>
  Number.isFinite(value) ? value : null;

const num = (value: FormulaValue): number | null =>
  typeof value === 'number' ? value : null;
const words = (value: FormulaValue): string =>
  typeof value === 'string' ? value : '';
const day = (value: FormulaValue) => (isDate(value) ? value : null);

/** `fn` over a number; nothing when the number is empty. */
const onNumber =
  (fn: (n: number) => number) =>
  ([value]: FormulaValue[]): FormulaValue => {
    const n = num(value ?? null);
    return n === null ? null : finite(fn(n));
  };

/** The unit a date function was given, singular or plural. */
export function unitOf(text: string): DateUnit | undefined {
  const lower = text.trim().toLowerCase();
  return DATE_UNITS.find((unit) => unit === lower || unit === `${lower}s`);
}

/** `text` with every `find` replaced, never past what a formula holds. */
function replaceAll(text: string, find: string, put: string): string {
  if (find === '') return text;
  let out = '';
  let from = 0;
  for (;;) {
    const at = text.indexOf(find, from);
    if (at < 0) break;
    out += text.slice(from, at) + put;
    // Moves on by at least one character each pass.
    from = at + find.length;
    if (out.length > 10_000) return bounded(out);
  }
  return bounded(out + text.slice(from));
}

/** Numbers among `args`, the empty ones left out. */
const numbers = (args: FormulaValue[]) =>
  args.filter((a): a is number => typeof a === 'number');

const datePart =
  (part: Parameters<typeof partOf>[1]) =>
  ([value]: FormulaValue[]): FormulaValue => {
    const date = day(value ?? null);
    return date ? partOf(date.start, part) : null;
  };

function moveDate(
  [date, amount, unit]: FormulaValue[],
  sign: 1 | -1,
): FormulaValue {
  const from = day(date ?? null);
  const by = num(amount ?? null);
  const units = unitOf(words(unit ?? null));
  if (!from || by === null || !units) return null;
  return addToDate(from, sign * by, units);
}

const LIST: FormulaFunction[] = [
  {
    name: 'if',
    usage: 'if(test, then, otherwise)',
    help: 'Gives `then` when the test is true, otherwise the last part.',
    group: 'Logic',
    params: [TICK, 'any', 'any'],
    returns: 'same',
  },
  {
    name: 'and',
    usage: 'and(a, b, …)',
    help: 'True when every part is true.',
    group: 'Logic',
    params: [TICK, TICK],
    min: 1,
    repeats: true,
    returns: 'checkbox',
  },
  {
    name: 'or',
    usage: 'or(a, b, …)',
    help: 'True when any part is true.',
    group: 'Logic',
    params: [TICK, TICK],
    min: 1,
    repeats: true,
    returns: 'checkbox',
  },
  {
    name: 'not',
    usage: 'not(a)',
    help: 'True when the part is false, and false when it is true.',
    group: 'Logic',
    params: [TICK],
    returns: 'checkbox',
    run: ([a]) => a !== true,
  },
  {
    name: 'empty',
    usage: 'empty(value)',
    help: 'True when the value is empty: no number, no text or no date.',
    group: 'Logic',
    params: ['any'],
    returns: 'checkbox',
    run: ([a]) => a === null || a === undefined || a === '' || a === false,
  },
  {
    name: 'abs',
    usage: 'abs(number)',
    help: 'The number without its minus sign.',
    group: 'Numbers',
    params: [NUMBER],
    returns: 'number',
    run: onNumber(Math.abs),
  },
  {
    name: 'round',
    usage: 'round(number, places)',
    help: 'The number rounded, to whole numbers or to some decimal places.',
    group: 'Numbers',
    params: [NUMBER, NUMBER],
    min: 1,
    returns: 'number',
    run: ([value, places]) => {
      const n = num(value ?? null);
      if (n === null) return null;
      const p = Math.max(0, Math.min(10, Math.trunc(num(places ?? null) ?? 0)));
      const scale = 10 ** p;
      return finite(Math.round(n * scale) / scale);
    },
  },
  {
    name: 'floor',
    usage: 'floor(number)',
    help: 'The number rounded down to a whole number.',
    group: 'Numbers',
    params: [NUMBER],
    returns: 'number',
    run: onNumber(Math.floor),
  },
  {
    name: 'ceil',
    usage: 'ceil(number)',
    help: 'The number rounded up to a whole number.',
    group: 'Numbers',
    params: [NUMBER],
    returns: 'number',
    run: onNumber(Math.ceil),
  },
  {
    name: 'sqrt',
    usage: 'sqrt(number)',
    help: 'The square root of the number.',
    group: 'Numbers',
    params: [NUMBER],
    returns: 'number',
    run: onNumber(Math.sqrt),
  },
  {
    name: 'pow',
    usage: 'pow(number, power)',
    help: 'The number to a power: pow(2, 3) is 8.',
    group: 'Numbers',
    params: [NUMBER, NUMBER],
    returns: 'number',
    run: ([a, b]) => {
      const base = num(a ?? null);
      const power = num(b ?? null);
      return base === null || power === null ? null : finite(base ** power);
    },
  },
  {
    name: 'mod',
    usage: 'mod(number, by)',
    help: 'What is left over after dividing: mod(7, 3) is 1.',
    group: 'Numbers',
    params: [NUMBER, NUMBER],
    returns: 'number',
    run: ([a, b]) => {
      const n = num(a ?? null);
      const by = num(b ?? null);
      return n === null || by === null ? null : finite(n % by);
    },
  },
  {
    name: 'min',
    usage: 'min(a, b, …)',
    help: 'The smallest of the numbers, leaving out empty ones.',
    group: 'Numbers',
    params: [NUMBER],
    repeats: true,
    returns: 'number',
    run: (args) => {
      const list = numbers(args);
      return list.length > 0 ? Math.min(...list) : null;
    },
  },
  {
    name: 'max',
    usage: 'max(a, b, …)',
    help: 'The largest of the numbers, leaving out empty ones.',
    group: 'Numbers',
    params: [NUMBER],
    repeats: true,
    returns: 'number',
    run: (args) => {
      const list = numbers(args);
      return list.length > 0 ? Math.max(...list) : null;
    },
  },
  {
    name: 'sum',
    usage: 'sum(a, b, …)',
    help: 'The numbers added up, leaving out empty ones.',
    group: 'Numbers',
    params: [NUMBER],
    repeats: true,
    returns: 'number',
    run: (args) => finite(numbers(args).reduce((a, b) => a + b, 0)),
  },
  {
    name: 'toNumber',
    usage: 'toNumber(value)',
    help: 'Text or a tick as a number: "12" is 12, true is 1.',
    group: 'Numbers',
    params: [['text', 'checkbox', 'number']],
    returns: 'number',
    run: ([a]) => {
      if (typeof a === 'number') return a;
      if (typeof a === 'boolean') return a ? 1 : 0;
      const typed = words(a ?? null).trim();
      // Plain digits only (no 0x, no 1e3). A comma is a decimal mark, but
      // "1,000" could be a thousand or one, so it is no number.
      if (typed === '' || typed.length > 100) return null;
      if (!/^[-+]?(\d+([.,]\d+)?|[.,]\d+)$/.test(typed)) return null;
      if (/,\d{3}$/.test(typed)) return null;
      const text = typed.replace(',', '.');
      return finite(Number(text));
    },
  },
  {
    name: 'length',
    usage: 'length(text)',
    help: 'How many characters the text has.',
    group: 'Text',
    params: [TEXT],
    returns: 'number',
    run: ([a]) => [...words(a ?? null)].length,
  },
  {
    name: 'concat',
    usage: 'concat(a, b, …)',
    help: 'The parts joined into one text.',
    group: 'Text',
    params: ['any'],
    repeats: true,
    returns: 'text',
    run: (args) => bounded(args.map(asText).join('')),
  },
  {
    name: 'format',
    usage: 'format(value)',
    help: 'Any value as text: a number, a tick or a date.',
    group: 'Text',
    params: ['any'],
    returns: 'text',
    run: ([a]) => asText(a ?? null),
  },
  {
    name: 'lower',
    usage: 'lower(text)',
    help: 'The text in small letters.',
    group: 'Text',
    params: [TEXT],
    returns: 'text',
    run: ([a]) => words(a ?? null).toLocaleLowerCase(),
  },
  {
    name: 'upper',
    usage: 'upper(text)',
    help: 'The text in capital letters.',
    group: 'Text',
    params: [TEXT],
    returns: 'text',
    run: ([a]) => bounded(words(a ?? null).toLocaleUpperCase()),
  },
  {
    name: 'trim',
    usage: 'trim(text)',
    help: 'The text without spaces at its start and end.',
    group: 'Text',
    params: [TEXT],
    returns: 'text',
    run: ([a]) => words(a ?? null).trim(),
  },
  {
    name: 'contains',
    usage: 'contains(text, words)',
    help: 'True when the text has the words in it, in any case.',
    group: 'Text',
    params: [TEXT, TEXT],
    returns: 'checkbox',
    run: ([a, b]) =>
      words(a ?? null)
        .toLocaleLowerCase()
        .includes(words(b ?? null).toLocaleLowerCase()),
  },
  {
    name: 'startsWith',
    usage: 'startsWith(text, words)',
    help: 'True when the text starts with the words.',
    group: 'Text',
    params: [TEXT, TEXT],
    returns: 'checkbox',
    run: ([a, b]) => words(a ?? null).startsWith(words(b ?? null)),
  },
  {
    name: 'endsWith',
    usage: 'endsWith(text, words)',
    help: 'True when the text ends with the words.',
    group: 'Text',
    params: [TEXT, TEXT],
    returns: 'checkbox',
    run: ([a, b]) => words(a ?? null).endsWith(words(b ?? null)),
  },
  {
    name: 'replace',
    usage: 'replace(text, find, with)',
    help: 'The text with every `find` replaced.',
    group: 'Text',
    params: [TEXT, TEXT, TEXT],
    returns: 'text',
    run: ([a, b, c]) =>
      replaceAll(words(a ?? null), words(b ?? null), words(c ?? null)),
  },
  {
    name: 'slice',
    usage: 'slice(text, from, to)',
    help: 'Part of the text, from one character to before another; the first is 0.',
    group: 'Text',
    params: [TEXT, NUMBER, NUMBER],
    min: 2,
    returns: 'text',
    run: ([a, from, to]) => {
      const chars = [...words(a ?? null)];
      const end = num(to ?? null);
      return chars
        .slice(
          Math.trunc(num(from ?? null) ?? 0),
          end === null ? undefined : Math.trunc(end),
        )
        .join('');
    },
  },
  {
    name: 'now',
    usage: 'now()',
    help: 'The day and time now.',
    group: 'Dates',
    params: [],
    returns: 'date',
    run: (_args, { now }) => ({ start: now }),
  },
  {
    name: 'today',
    usage: 'today()',
    help: 'Today’s date.',
    group: 'Dates',
    params: [],
    returns: 'date',
    run: (_args, { now }) => ({ start: now.slice(0, 10) }),
  },
  {
    name: 'dateAdd',
    usage: 'dateAdd(date, amount, unit)',
    help: 'The date moved later by an amount of "years", "months", "weeks", "days", "hours" or "minutes".',
    group: 'Dates',
    params: [DATE, NUMBER, TEXT],
    returns: 'date',
    run: (args) => moveDate(args, 1),
  },
  {
    name: 'dateSubtract',
    usage: 'dateSubtract(date, amount, unit)',
    help: 'The date moved earlier by an amount of "years", "months", "weeks", "days", "hours" or "minutes".',
    group: 'Dates',
    params: [DATE, NUMBER, TEXT],
    returns: 'date',
    run: (args) => moveDate(args, -1),
  },
  {
    name: 'dateBetween',
    usage: 'dateBetween(a, b, unit)',
    help: 'How many whole units from b to a: dateBetween(prop("Due"), today(), "days").',
    group: 'Dates',
    params: [DATE, DATE, TEXT],
    returns: 'number',
    run: ([a, b, unit]) => {
      const to = day(a ?? null);
      const from = day(b ?? null);
      const units = unitOf(words(unit ?? null));
      return to && from && units
        ? unitsBetween(to.start, from.start, units)
        : null;
    },
  },
  {
    name: 'dateRange',
    usage: 'dateRange(start, end)',
    help: 'A date range from the first date to the second.',
    group: 'Dates',
    params: [DATE, DATE],
    returns: 'date',
    run: ([a, b]) => {
      const from = day(a ?? null);
      const to = day(b ?? null);
      return from && to ? rangeOf(from, to) : null;
    },
  },
  {
    name: 'start',
    usage: 'start(date)',
    help: 'The first day of a date range.',
    group: 'Dates',
    params: [DATE],
    returns: 'date',
    run: ([a]) => {
      const date = day(a ?? null);
      return date ? { start: date.start } : null;
    },
  },
  {
    name: 'end',
    usage: 'end(date)',
    help: 'The last day of a date range; the date itself when it has no end.',
    group: 'Dates',
    params: [DATE],
    returns: 'date',
    run: ([a]) => {
      const date = day(a ?? null);
      return date ? { start: date.end ?? date.start } : null;
    },
  },
  {
    name: 'parseDate',
    usage: 'parseDate(text)',
    help: 'Text like "2026-12-31" or "2026-12-31 14:30" as a date.',
    group: 'Dates',
    params: [TEXT],
    returns: 'date',
    run: ([a]) => dateFrom(words(a ?? null)),
  },
  {
    name: 'year',
    usage: 'year(date)',
    help: 'The year of a date, like 2026.',
    group: 'Dates',
    params: [DATE],
    returns: 'number',
    run: datePart('year'),
  },
  {
    name: 'month',
    usage: 'month(date)',
    help: 'The month of a date, 1 for January to 12 for December.',
    group: 'Dates',
    params: [DATE],
    returns: 'number',
    run: datePart('month'),
  },
  {
    name: 'day',
    usage: 'day(date)',
    help: 'The day of the month, 1 to 31.',
    group: 'Dates',
    params: [DATE],
    returns: 'number',
    run: datePart('day'),
  },
  {
    name: 'weekday',
    usage: 'weekday(date)',
    help: 'The day of the week, 1 for Monday to 7 for Sunday.',
    group: 'Dates',
    params: [DATE],
    returns: 'number',
    run: datePart('weekday'),
  },
  {
    name: 'hour',
    usage: 'hour(date)',
    help: 'The hour of a date’s time, 0 to 23.',
    group: 'Dates',
    params: [DATE],
    returns: 'number',
    run: datePart('hour'),
  },
  {
    name: 'minute',
    usage: 'minute(date)',
    help: 'The minutes of a date’s time, 0 to 59.',
    group: 'Dates',
    params: [DATE],
    returns: 'number',
    run: datePart('minute'),
  },
];

/** Every function a formula can call, in the order the editor lists them. */
export const FORMULA_FUNCTIONS: readonly FormulaFunction[] = LIST;

const BY_NAME = new Map(LIST.map((fn) => [fn.name.toLowerCase(), fn]));

/** The function `name` calls, in any case, if there is one. */
export const functionNamed = (name: string): FormulaFunction | undefined =>
  BY_NAME.get(name.toLowerCase());

/** The moment a run reads, once for all its rows. */
export const runNow = (now = new Date()): RunContext => ({
  now: localMoment(now.toISOString()),
});
