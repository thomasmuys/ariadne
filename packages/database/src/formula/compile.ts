import {
  ROW_AUTHOR_NAMES,
  type DatabaseRow,
  type Property,
} from '@ariadne/contracts';
import { asRead, type Field } from '../fields.ts';
import {
  functionNamed,
  FORMULA_FUNCTIONS,
  unitOf,
  type FormulaFunction,
  type RunContext,
} from './functions.ts';
import { FormulaError, type BinaryOp, type FormulaNode } from './syntax.ts';
import {
  asText,
  bounded,
  compare,
  isDate,
  localMoment,
  same,
  type FormulaType,
  type FormulaValue,
} from './values.ts';

/*
 * A formula checked and made ready to run (#913): each part's type is
 * known before any row is read, so a mistake is said in plain words once,
 * and each part becomes a small function over a row. Every part counts a
 * step, and a run that takes more than `MAX_STEPS` for one row gives
 * nothing for it rather than holding up the reader.
 */

/** Most parts one formula may work out for one row. */
export const MAX_STEPS = 10_000;

/** One row's run: the row, the moment, steps so far and other formulas. */
export interface RowRun {
  row: DatabaseRow;
  context: RunContext;
  steps: number;
  /** Another formula's value for this row, worked out before. */
  formula(id: string): FormulaValue;
}

export type Run = (run: RowRun) => FormulaValue;

export interface Checked {
  type: FormulaType;
  run: Run;
}

/** What `prop("…")` reads, as the formula's database knows it. */
export interface Scope {
  read(name: string, at: number): Checked;
}

/** Thrown when a row's run takes too many steps. */
export class StepLimit extends Error {
  constructor() {
    super('This formula takes too many steps.');
    this.name = 'StepLimit';
  }
}

/** Each type in words: "a number", "text". */
const TYPE_WORDS: Record<FormulaType, string> = {
  number: 'a number',
  text: 'text',
  checkbox: 'true or false',
  date: 'a date',
};

/** `run` counting a step each time it runs. */
const counted =
  (run: Run): Run =>
  (row) => {
    row.steps += 1;
    if (row.steps > MAX_STEPS) throw new StepLimit();
    return run(row);
  };

const finite = (n: number): number | null => (Number.isFinite(n) ? n : null);

const ARITHMETIC: Record<string, (a: number, b: number) => number> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
  '%': (a, b) => a % b,
  '^': (a, b) => a ** b,
};

const ASK_ADD = 'To move a date, use dateAdd(date, 3, "days").';
const ASK_BETWEEN = 'To count between dates, use dateBetween(a, b, "days").';

type Binary = FormulaNode & { kind: 'binary' };

/** Both parts' types in words: "a number and text". */
const kindsOf = (left: Checked, right: Checked) =>
  `${TYPE_WORDS[left.type]} and ${TYPE_WORDS[right.type]}`;

/** `and` and `or`: two tests that are true or false. */
function checkJoin({ op, at }: Binary, left: Checked, right: Checked): Checked {
  if (left.type !== 'checkbox' || right.type !== 'checkbox') {
    throw new FormulaError(
      `${op} joins two tests that are true or false, not ${kindsOf(left, right)}.`,
      at,
    );
  }
  return op === 'and'
    ? {
        type: 'checkbox',
        run: (r) => left.run(r) === true && right.run(r) === true,
      }
    : {
        type: 'checkbox',
        run: (r) => left.run(r) === true || right.run(r) === true,
      };
}

/** `==` and `!=`: two things of the same kind. */
function checkEqual(
  { op, at }: Binary,
  left: Checked,
  right: Checked,
): Checked {
  if (left.type !== right.type) {
    throw new FormulaError(
      `${op} compares two things of the same kind, not ${kindsOf(left, right)}. format() turns anything into text.`,
      at,
    );
  }
  const equal = op === '==';
  return {
    type: 'checkbox',
    run: (r) => same(left.run(r), right.run(r)) === equal,
  };
}

const ORDER_TESTS: Partial<Record<BinaryOp, (c: number) => boolean>> = {
  '<': (c) => c < 0,
  '<=': (c) => c <= 0,
  '>': (c) => c > 0,
  '>=': (c) => c >= 0,
};

/** `<`, `<=`, `>` and `>=`: two numbers, texts or dates; empty is never. */
function checkOrder(
  { op, at }: Binary,
  left: Checked,
  right: Checked,
  test: (c: number) => boolean,
): Checked {
  if (left.type !== right.type || left.type === 'checkbox') {
    throw new FormulaError(
      `${op} compares two numbers, texts or dates, not ${kindsOf(left, right)}.`,
      at,
    );
  }
  return {
    type: 'checkbox',
    run: (r) => {
      const a = left.run(r);
      const b = right.run(r);
      return a !== null && b !== null && test(compare(a, b));
    },
  };
}

/** Joining text with `+`: anything but a date. */
function checkJoinText({ at }: Binary, left: Checked, right: Checked): Checked {
  if (left.type === 'date' || right.type === 'date') {
    throw new FormulaError(`+ can't join a date. Use format(date) first.`, at);
  }
  return {
    type: 'text',
    run: (r) => bounded(asText(left.run(r)) + asText(right.run(r))),
  };
}

/** Sums on numbers; an empty part gives nothing. */
function checkArithmetic(
  { op, at }: Binary,
  left: Checked,
  right: Checked,
): Checked {
  if (left.type !== 'number' || right.type !== 'number') {
    const dates = left.type === 'date' || right.type === 'date';
    const between = left.type === 'date' && right.type === 'date' && op === '-';
    const hint = between ? ` ${ASK_BETWEEN}` : dates ? ` ${ASK_ADD}` : '';
    throw new FormulaError(
      `${op} works on numbers${op === '+' ? ' or text' : ''}, not ${kindsOf(left, right)}.${hint}`,
      at,
    );
  }
  const fn = ARITHMETIC[op] ?? ((a: number) => a);
  return {
    type: 'number',
    run: (r) => {
      const a = left.run(r);
      const b = right.run(r);
      if (typeof a !== 'number' || typeof b !== 'number') return null;
      return finite(fn(a, b));
    },
  };
}

/** An operator's parts checked: what they give, or why they can't. */
function checkBinary(node: Binary, left: Checked, right: Checked): Checked {
  const { op } = node;
  if (op === 'and' || op === 'or') return checkJoin(node, left, right);
  if (op === '==' || op === '!=') return checkEqual(node, left, right);
  const order = ORDER_TESTS[op];
  if (order) return checkOrder(node, left, right, order);
  if (op === '+' && (left.type === 'text' || right.type === 'text')) {
    return checkJoinText(node, left, right);
  }
  return checkArithmetic(node, left, right);
}

/** The names of a function's parts, from its usage: `date`, `amount`. */
function partNames(fn: FormulaFunction): string[] {
  const inside = fn.usage.slice(fn.usage.indexOf('(') + 1, -1);
  return inside.split(',').map((part) => part.trim());
}

/** How many parts `fn` takes, in words: "2", "1 or 2", "at least 1". */
function countWords(fn: FormulaFunction): string {
  const min = fn.min ?? fn.params.length;
  if (fn.repeats) return `at least ${min}`;
  if (min === fn.params.length) return String(min);
  return `${min} to ${fn.params.length}`;
}

/** The closest of `names` to `name`, if one is a small slip away. */
export function closest(
  name: string,
  names: readonly string[],
): string | undefined {
  const fold = name.toLowerCase();
  let best: string | undefined;
  let bestDistance = Math.max(2, Math.floor(fold.length / 3)) + 1;
  for (const candidate of names) {
    const distance = editDistance(fold, candidate.toLowerCase(), bestDistance);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

/** Edits between `a` and `b`, or `limit` once it is reached. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) >= limit) return limit;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(
        (previous[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
      row.push(value);
      least = Math.min(least, value);
    }
    if (least >= limit) return limit;
    previous = row;
  }
  return Math.min(previous[b.length] ?? limit, limit);
}

/** A call's parts checked against what its function takes. */
function checkCall(
  node: FormulaNode & { kind: 'call' },
  scope: Scope,
): Checked {
  const fn = functionNamed(node.name);
  if (!fn) {
    const near = closest(
      node.name,
      FORMULA_FUNCTIONS.map((f) => f.name),
    );
    throw new FormulaError(
      `There is no function ${node.name}.${near ? ` Did you mean ${near}?` : ''}`,
      node.at,
    );
  }
  const min = fn.min ?? fn.params.length;
  const count = node.args.length;
  if (count < min || (!fn.repeats && count > fn.params.length)) {
    throw new FormulaError(
      `${fn.name} takes ${countWords(fn)} ${min === 1 && !fn.repeats && fn.params.length === 1 ? 'part' : 'parts'}, not ${count}: ${fn.usage}.`,
      node.at,
    );
  }
  const names = partNames(fn);
  const args = node.args.map((arg, i) => {
    const checked = check(arg, scope);
    const at = Math.min(i, fn.params.length - 1);
    const param = fn.params[at] ?? 'any';
    if (param !== 'any' && !param.includes(checked.type)) {
      const wanted = param.map((t) => TYPE_WORDS[t]).join(' or ');
      throw new FormulaError(
        `In ${fn.usage}, ${names[at] ?? 'each part'} should be ${wanted}, not ${TYPE_WORDS[checked.type]}.`,
        arg.at,
      );
    }
    if (names[at] === 'unit' && arg.kind === 'text' && !unitOf(arg.value)) {
      throw new FormulaError(
        `“${arg.value}” is no unit: use "years", "months", "weeks", "days", "hours" or "minutes".`,
        arg.at,
      );
    }
    return checked;
  });
  return callOf(fn, args, node.at);
}

/** A checked call ready to run; `if`, `and` and `or` read parts as needed. */
function callOf(fn: FormulaFunction, args: Checked[], at: number): Checked {
  const runs = args.map((arg) => arg.run);
  if (fn.name === 'if') {
    const [test, then, otherwise] = args;
    if (!test || !then || !otherwise) throw new FormulaError(fn.usage, at);
    return choose(test, then, otherwise, at);
  }
  if (fn.name === 'and') {
    return {
      type: 'checkbox',
      run: (r) => runs.every((run) => run(r) === true),
    };
  }
  if (fn.name === 'or') {
    return {
      type: 'checkbox',
      run: (r) => runs.some((run) => run(r) === true),
    };
  }
  const work = fn.run ?? (() => null);
  const type = fn.returns === 'same' ? (args[1]?.type ?? 'text') : fn.returns;
  return {
    type,
    run: (r) =>
      work(
        runs.map((run) => run(r)),
        r.context,
      ),
  };
}

/** `test ? then : otherwise`, both sides the same type. */
function choose(
  test: Checked,
  then: Checked,
  otherwise: Checked,
  at: number,
): Checked {
  if (test.type !== 'checkbox') {
    throw new FormulaError(
      `The test of an if must be true or false, not ${TYPE_WORDS[test.type]}.`,
      at,
    );
  }
  if (then.type !== otherwise.type) {
    throw new FormulaError(
      `An if must give the same kind either way, not ${TYPE_WORDS[then.type]} and ${TYPE_WORDS[otherwise.type]}. format() turns anything into text.`,
      at,
    );
  }
  return {
    type: then.type,
    run: (r) => (test.run(r) === true ? then.run(r) : otherwise.run(r)),
  };
}

/** `node` checked against `scope`: its type and how it runs. */
export function check(node: FormulaNode, scope: Scope): Checked {
  const made = checkNode(node, scope);
  return { type: made.type, run: counted(made.run) };
}

function checkNode(node: FormulaNode, scope: Scope): Checked {
  switch (node.kind) {
    case 'number': {
      const { value } = node;
      return { type: 'number', run: () => value };
    }
    case 'text': {
      const { value } = node;
      return { type: 'text', run: () => value };
    }
    case 'checkbox': {
      const { value } = node;
      return { type: 'checkbox', run: () => value };
    }
    case 'prop':
      return scope.read(node.name, node.at);
    case 'call':
      return checkCall(node, scope);
    case 'not': {
      const arg = check(node.arg, scope);
      if (arg.type !== 'checkbox') {
        throw new FormulaError(
          `not turns a test that is true or false around, not ${TYPE_WORDS[arg.type]}.`,
          node.at,
        );
      }
      return { type: 'checkbox', run: (r) => arg.run(r) !== true };
    }
    case 'negate': {
      const arg = check(node.arg, scope);
      if (arg.type !== 'number') {
        throw new FormulaError(
          `A minus sign goes before a number, not ${TYPE_WORDS[arg.type]}.`,
          node.at,
        );
      }
      return {
        type: 'number',
        run: (r) => {
          const value = arg.run(r);
          return typeof value === 'number' ? -value : null;
        },
      };
    }
    case 'binary':
      return checkBinary(
        node,
        check(node.left, scope),
        check(node.right, scope),
      );
    case 'choose':
      return choose(
        check(node.test, scope),
        check(node.then, scope),
        check(node.otherwise, scope),
        node.at,
      );
  }
}

/** The row's title, as `prop("Title")` reads it. */
const TITLE_READ: Checked = {
  type: 'text',
  run: (r) => r.row.title.trim() || null,
};

/** A stored value as text, number or date; null when it is none. */
const asWords = (value: unknown): FormulaValue =>
  typeof value === 'string' && value !== '' ? value : null;
const asNumber = (value: unknown): FormulaValue =>
  typeof value === 'number' ? value : null;
const asDate = (value: unknown): FormulaValue =>
  isDate((value ?? null) as FormulaValue) ? (value as FormulaValue) : null;

/** Reads property `id`'s stored values as `type`, through `read`. */
const stored = (
  id: string,
  type: FormulaType,
  read: (value: unknown) => FormulaValue,
): Checked => ({ type, run: (r) => read(r.row.values[id]) });

/** A select's, status's or multi-select's options by name, joined by commas. */
function choiceReader(property: Property): Checked {
  const names = new Map(
    (property.options.choices ?? []).map((c) => [c.id, c.name]),
  );
  return stored(property.id, 'text', (value) => {
    const ids = Array.isArray(value) ? value : [value];
    const shown = ids.flatMap((choice) => {
      const name = typeof choice === 'string' && names.get(choice);
      return name ? [name] : [];
    });
    return shown.length > 0 ? shown.join(', ') : null;
  });
}

/** How a formula reads each type it can read, from the property. */
const READERS: Partial<Record<Property['type'], (p: Property) => Checked>> = {
  text: (p) => stored(p.id, 'text', asWords),
  url: (p) => stored(p.id, 'text', asWords),
  email: (p) => stored(p.id, 'text', asWords),
  phone: (p) => stored(p.id, 'text', asWords),
  number: (p) => stored(p.id, 'number', asNumber),
  id: (p) => stored(p.id, 'number', asNumber),
  checkbox: (p) => stored(p.id, 'checkbox', (value) => value === true),
  date: (p) => stored(p.id, 'date', asDate),
  select: choiceReader,
  status: choiceReader,
  multiSelect: choiceReader,
  createdTime: () => ({
    type: 'date',
    run: (r) => ({ start: localMoment(r.row.createdAt) }),
  }),
  editedTime: () => ({
    type: 'date',
    run: (r) => ({ start: localMoment(r.row.updatedAt) }),
  }),
  createdBy: () => ({
    type: 'text',
    run: (r) => ROW_AUTHOR_NAMES[r.row.createdBy],
  }),
  editedBy: () => ({
    type: 'text',
    run: (r) => ROW_AUTHOR_NAMES[r.row.editedBy],
  }),
  rollup: (p) => rollupReader(p),
};

/**
 * How a formula reads `property`, a property of its own database other
 * than a formula: its values as numbers, words, ticks or dates. Undefined
 * for what a formula can't read yet: relations and people.
 */
export const readerOf = (property: Property): Checked | undefined =>
  READERS[property.type]?.(property);

/** A rollup as what it comes to: a number, a date or words. */
function rollupReader(property: Property): Checked {
  const read: Field = asRead(property);
  if (read.type === 'number') return stored(property.id, 'number', asNumber);
  if (read.type === 'date') return stored(property.id, 'date', asDate);
  return stored(property.id, 'text', asWords);
}

export { TITLE_READ };
