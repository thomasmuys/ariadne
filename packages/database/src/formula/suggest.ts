import { PROPERTY_TYPE_NAMES, type Property } from '@ariadne/contracts';
import { readerOf } from './compile.ts';
import { FORMULA_FUNCTIONS } from './functions.ts';
import { tokenize, type Token } from './syntax.ts';

/*
 * What a formula's editor offers as you type (#913): functions as their
 * name starts, and properties both by name and inside `prop("…")`. Each
 * suggestion says what text it puts in and where the caret goes.
 */

export interface FormulaSuggestion {
  /** What the list shows: `dateAdd`, `Price`. */
  label: string;
  /** Its second line: how a function is called and what it does, or a property's type. */
  detail: string;
  kind: 'function' | 'property';
  /** What replaces the typed part. */
  insert: string;
  /** Where the caret goes, counted from the start of what was put in. */
  caret: number;
}

export interface FormulaSuggestions {
  /** The typed part the chosen suggestion replaces: `from` up to `to`. */
  from: number;
  to: number;
  items: FormulaSuggestion[];
}

/** Most suggestions the list shows at once. */
const MOST = 150;

const fold = (text: string) => text.toLocaleLowerCase();

/** `name` in quotes, as a formula writes it. */
const quoted = (name: string) =>
  `"${name.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

interface Named {
  name: string;
  detail: string;
}

/** The title and the properties a formula can read, in order. */
function readable(properties: readonly Property[], self: string): Named[] {
  const own = properties.flatMap((p) =>
    p.id !== self && (p.type === 'formula' || readerOf(p))
      ? [{ name: p.name, detail: PROPERTY_TYPE_NAMES[p.type] }]
      : [],
  );
  const hasTitle = properties.some((p) => fold(p.name) === 'title');
  return hasTitle
    ? own
    : [{ name: 'Title', detail: 'The row’s title' }, ...own];
}

/** `items` whose names start with `typed`, then those that hold it. */
function matching<T extends { name: string }>(
  items: readonly T[],
  typed: string,
): T[] {
  const want = fold(typed);
  const starts = items.filter((item) => fold(item.name).startsWith(want));
  const holds = items.filter(
    (item) =>
      !fold(item.name).startsWith(want) && fold(item.name).includes(want),
  );
  return [...starts, ...holds];
}

const asProperty = ({ name, detail }: Named): FormulaSuggestion => {
  const insert = `prop(${quoted(name)})`;
  return {
    label: name,
    detail,
    kind: 'property',
    insert,
    caret: insert.length,
  };
};

const FUNCTIONS: FormulaSuggestion[] = FORMULA_FUNCTIONS.map((fn) => {
  const insert = `${fn.name}()`;
  return {
    label: fn.name,
    detail: `${fn.usage}: ${fn.help}`,
    kind: 'function',
    insert,
    // Inside the brackets, or after them when it takes nothing.
    caret: fn.params.length === 0 ? insert.length : insert.length - 1,
  };
});

/** The functions by name, for `matching`. */
const NAMED_FUNCTIONS = FUNCTIONS.map((suggestion) => ({
  name: suggestion.label,
  suggestion,
}));

/** The tokens before the caret, or undefined when they can't be read. */
function tokensBefore(expression: string, caret: number): Token[] | undefined {
  try {
    return tokenize(expression.slice(0, caret));
  } catch {
    return undefined;
  }
}

/** Inside `prop("…`: the names that match, closing the quote and bracket. */
function insideProp(
  tokens: readonly Token[],
  expression: string,
  caret: number,
  names: readonly Named[],
): FormulaSuggestions | undefined {
  const [call, open, last] = tokens.slice(-3);
  const inside =
    last?.kind === 'text' &&
    !last.closed &&
    call?.kind === 'name' &&
    fold(call.value) === 'prop' &&
    open?.kind === 'symbol' &&
    open.value === '(';
  if (!inside) return undefined;
  const after = expression.slice(caret);
  const closes = after.startsWith('")') ? 2 : after.startsWith('"') ? 1 : 0;
  const items = matching(names, last.value).map(({ name, detail }) => {
    const insert = `${quoted(name)})`;
    return {
      label: name,
      detail,
      kind: 'property' as const,
      insert,
      caret: insert.length,
    };
  });
  return items.length > 0
    ? { from: last.at, to: caret + closes, items: items.slice(0, MOST) }
    : undefined;
}

/** A word being typed: the functions, then the properties, that match it. */
function forWord(
  tokens: readonly Token[],
  caret: number,
  names: readonly Named[],
): FormulaSuggestions | undefined {
  const last = tokens.at(-1);
  if (last?.kind !== 'name' || last.end !== caret) return undefined;
  const fns = matching(NAMED_FUNCTIONS, last.value).map((f) => f.suggestion);
  const props = matching(names, last.value).map(asProperty);
  const items = [...fns, ...props].slice(0, MOST);
  return items.length > 0 ? { from: last.at, to: caret, items } : undefined;
}

/**
 * What to offer at `caret` in `expression`, a formula of a database with
 * `properties` (`self` is the formula's own id). Undefined when nothing
 * fits; `all` asks for everything even with nothing typed (Ctrl+Space).
 */
export function formulaSuggestions(
  expression: string,
  caret: number,
  properties: readonly Property[],
  { self = '', all = false }: { self?: string; all?: boolean } = {},
): FormulaSuggestions | undefined {
  const tokens = tokensBefore(expression, caret);
  if (!tokens) return undefined;
  const names = readable(properties, self);
  const found =
    insideProp(tokens, expression, caret, names) ??
    forWord(tokens, caret, names);
  if (found || !all) return found;
  const items = [...names.map(asProperty), ...FUNCTIONS].slice(0, MOST);
  return { from: caret, to: caret, items };
}
