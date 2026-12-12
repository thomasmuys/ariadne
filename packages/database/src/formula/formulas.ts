import {
  MAX_PROPERTY_TEXT,
  PROPERTY_TYPE_NAMES,
  type DatabaseRow,
  type DateValue,
  type FormulaResult,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';
import {
  check,
  closest,
  readerOf,
  StepLimit,
  TITLE_READ,
  type Checked,
  type RowRun,
  type Run,
} from './compile.ts';
import { runNow } from './functions.ts';
import { FormulaError, parseFormula, tokenize } from './syntax.ts';
import { isDate, type FormulaType, type FormulaValue } from './values.ts';

/*
 * Formula properties (#913): a formula works each row's value out from the
 * row's other properties when rows are read, like a rollup, so it is never
 * stored and never stale. The host fills formulas in after rollups, so a
 * formula can read a rollup, and views filter, sort, group and total it as
 * the number, words, tick or date it comes to.
 */

/** A formula of a database, checked: what it gives and how it runs. */
interface Compiled {
  id: string;
  type: FormulaType;
  run: Run;
}

/** A database's formulas, checked together, since one can read another. */
export interface FormulaSet {
  /** The formulas that work, each after the formulas it reads. */
  ready: Compiled[];
  /**
   * Why each formula that can't be worked out can't, in plain words, and
   * the character in its words where the mistake is.
   */
  problems: Map<string, { message: string; at: number }>;
}

const fold = (name: string) => name.toLocaleLowerCase();

/** The property `name` names among `properties`, exactly or in any case. */
function propertyNamed(
  properties: readonly Property[],
  name: string,
): Property | undefined {
  return (
    properties.find((p) => p.name === name) ??
    properties.find((p) => fold(p.name) === fold(name))
  );
}

/** A formula's words, read as one: its parse, or the mistake in it. */
const expressionOf = (property: Property): string =>
  property.options.formula?.expression ?? '';

/** Checks `properties`' formulas, in an order where each reads only earlier ones. */
export function compileFormulas(properties: readonly Property[]): FormulaSet {
  const done = new Map<string, Compiled>();
  const problems: FormulaSet['problems'] = new Map();
  const ready: Compiled[] = [];
  const visiting = new Set<string>();
  /** Formulas that read themselves back through others. */
  const loops = new Set<string>();

  function compileOne(property: Property): void {
    if (done.has(property.id) || problems.has(property.id)) return;
    visiting.add(property.id);
    try {
      const checked = check(parseFormula(expressionOf(property)), {
        read: (name, at) => readProperty(property, name, at),
      });
      const made = { id: property.id, type: checked.type, run: checked.run };
      done.set(property.id, made);
      ready.push(made);
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      problems.set(property.id, { message: error.message, at: error.at });
    } finally {
      visiting.delete(property.id);
    }
  }

  function readProperty(self: Property, name: string, at: number): Checked {
    const found = propertyNamed(properties, name);
    if (!found) {
      if (fold(name) === 'title') return TITLE_READ;
      const near = closest(
        name,
        properties.map((p) => p.name),
      );
      throw new FormulaError(
        `This database has no property “${name}”.${near ? ` Did you mean ${near}?` : ''}`,
        at,
      );
    }
    if (found.id === self.id) {
      throw new FormulaError('A formula can’t read itself.', at);
    }
    if (found.type !== 'formula') {
      const reader = readerOf(found);
      if (!reader) {
        throw new FormulaError(
          `A formula can’t read ${found.name}, a ${PROPERTY_TYPE_NAMES[found.type]}, yet.${found.type === 'relation' ? ' Add a rollup over it and read that.' : ''}`,
          at,
        );
      }
      return reader;
    }
    const readsBack = () =>
      new FormulaError(
        `${found.name} reads this formula back, so neither can be worked out.`,
        at,
      );
    if (visiting.has(found.id)) {
      // Every formula on the way round reads itself back.
      const stack = [...visiting];
      for (const id of stack.slice(stack.indexOf(found.id))) loops.add(id);
      throw readsBack();
    }
    compileOne(found);
    const made = done.get(found.id);
    if (!made && loops.has(self.id)) throw readsBack();
    if (!made) {
      throw new FormulaError(
        `${found.name} has a mistake of its own: fix it first.`,
        at,
      );
    }
    const { id } = found;
    return { type: made.type, run: (r) => r.formula(id) };
  }

  for (const property of properties) {
    if (property.type === 'formula') compileOne(property);
  }
  return { ready, problems };
}

/** What a formula's value is stored as in a row, or undefined for none. */
function stored(value: FormulaValue): PropertyValue | undefined {
  if (value === null || value === false) return undefined;
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    if (value === '') return undefined;
    return value.length <= MAX_PROPERTY_TEXT
      ? value
      : `${value.slice(0, MAX_PROPERTY_TEXT - 1)}…`;
  }
  if (value === true) return true;
  return isDate(value) ? (value satisfies DateValue) : undefined;
}

/**
 * Fills in each row's formulas among `properties`, after its rollups.
 * A formula with a mistake, or a run that takes too long for a row, leaves
 * that row's value empty. `now` is read once, so every row sees the same
 * moment.
 */
export function computeFormulas(
  properties: readonly Property[],
  rows: readonly DatabaseRow[],
  now = new Date(),
  set: FormulaSet = compileFormulas(properties),
): void {
  if (set.ready.length === 0 && set.problems.size === 0) return;
  const context = runNow(now);
  const values = new Map<string, FormulaValue>();
  for (const row of rows) {
    values.clear();
    const run: RowRun = {
      row,
      context,
      steps: 0,
      formula: (id) => values.get(id) ?? null,
    };
    for (const formula of set.ready) {
      run.steps = 0;
      let value: FormulaValue;
      try {
        value = formula.run(run);
      } catch (error) {
        if (!(error instanceof StepLimit)) throw error;
        value = null;
      }
      values.set(formula.id, value);
      const kept = stored(value);
      if (kept === undefined) delete row.values[formula.id];
      else row.values[formula.id] = kept;
    }
    for (const id of set.problems.keys()) delete row.values[id];
  }
}

/** What each formula among `properties` gives, or why it can't. */
export function formulaResults(
  properties: readonly Property[],
): Map<string, { result: FormulaResult } | { problem: string }> {
  const { ready, problems } = compileFormulas(properties);
  const found = new Map<
    string,
    { result: FormulaResult } | { problem: string }
  >();
  for (const formula of ready) {
    found.set(formula.id, { result: { type: formula.type } });
  }
  for (const [id, { message }] of problems) found.set(id, { problem: message });
  return found;
}

/** A formula's words checked on a database: what it gives, or what is wrong and where. */
export type FormulaCheck =
  { type: FormulaType } | { problem: string; at: number };

/**
 * Checks `expression` as a formula of a database whose properties are
 * `properties`; `self` and `name` are the formula's own id and name, when
 * known, so it can't read itself.
 */
export function checkFormula(
  properties: readonly Property[],
  expression: string,
  self = '',
  name = properties.find((p) => p.id === self)?.name ?? '',
): FormulaCheck {
  const probe: Property = {
    id: self || 'formula-being-checked',
    databaseId:
      properties[0]?.databaseId ?? '00000000-0000-0000-0000-000000000000',
    name,
    type: 'formula',
    options: { formula: { expression } },
  };
  const others = properties.filter((p) => p.id !== probe.id);
  // Only the probe's mistakes count: another formula's are its own.
  try {
    parseFormula(expression);
  } catch (error) {
    if (error instanceof FormulaError) {
      return { problem: error.message, at: error.at };
    }
    throw error;
  }
  const set = compileFormulas([...others, probe]);
  const made = set.ready.find((f) => f.id === probe.id);
  if (made) return { type: made.type };
  const { message, at } = set.problems.get(probe.id) ?? {
    message: 'This formula can’t be worked out.',
    at: 0,
  };
  return { problem: message, at };
}

/** `name` in quotes, as a formula writes it. */
const quoted = (name: string) =>
  `"${name.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

/**
 * `expression` with every `prop("from")` reading `prop("to")`, for a
 * property renamed from `from` to `to`. Left as it is when it doesn't read
 * `from` or can't be read at all.
 */
export function renameInFormula(
  expression: string,
  from: string,
  to: string,
): string {
  let tokens;
  try {
    tokens = tokenize(expression);
  } catch {
    return expression;
  }
  let out = '';
  let kept = 0;
  for (let i = 0; i + 3 < tokens.length; i += 1) {
    const [name, open, text, close] = tokens.slice(i, i + 4);
    if (
      name?.kind === 'name' &&
      fold(name.value) === 'prop' &&
      open?.kind === 'symbol' &&
      open.value === '(' &&
      text?.kind === 'text' &&
      fold(text.value) === fold(from) &&
      close?.kind === 'symbol' &&
      close.value === ')'
    ) {
      out += expression.slice(kept, text.at) + quoted(to);
      kept = text.end;
    }
  }
  return out + expression.slice(kept);
}
