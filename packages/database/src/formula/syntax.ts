import { MAX_FORMULA_LENGTH } from '@ariadne/contracts';

/*
 * A formula's words as a tree (#913). Formulas are typed by the user or an
 * agent, so this reads untrusted text: a hand-written lexer and parser with
 * a length cap, a nesting cap and every loop taking at least one character
 * or token, so no input can make it run long or deep.
 */

/** Deepest nesting of brackets, calls and operators a formula may have. */
export const MAX_DEPTH = 40;

/** `name` in quotes, as a formula writes it. */
export const quoted = (name: string) =>
  `"${name.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

/** A mistake in a formula, in plain words, with where it was found. */
export class FormulaError extends Error {
  /** The character the mistake starts at. */
  readonly at: number;

  constructor(message: string, at: number) {
    super(message);
    this.name = 'FormulaError';
    this.at = at;
  }
}

export type BinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
  | '^'
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | 'and'
  | 'or';

/** A part of a formula, with the character it starts at. */
export type FormulaNode =
  | { kind: 'number'; value: number; at: number }
  | { kind: 'text'; value: string; at: number }
  | { kind: 'checkbox'; value: boolean; at: number }
  | { kind: 'prop'; name: string; at: number }
  | { kind: 'call'; name: string; args: FormulaNode[]; at: number }
  | { kind: 'not'; arg: FormulaNode; at: number }
  | { kind: 'negate'; arg: FormulaNode; at: number }
  | {
      kind: 'binary';
      op: BinaryOp;
      left: FormulaNode;
      right: FormulaNode;
      at: number;
    }
  | {
      kind: 'choose';
      test: FormulaNode;
      then: FormulaNode;
      otherwise: FormulaNode;
      at: number;
    };

export type Token =
  | { kind: 'number'; value: number; at: number; end: number }
  | { kind: 'text'; value: string; at: number; end: number; closed: boolean }
  | { kind: 'name'; value: string; at: number; end: number }
  | { kind: 'symbol'; value: string; at: number; end: number };

const SYMBOLS = [
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '(',
  ')',
  ',',
  '+',
  '-',
  '*',
  '/',
  '%',
  '^',
  '<',
  '>',
  '!',
  '?',
  ':',
  '=',
] as const;

const isDigit = (c: string) => c >= '0' && c <= '9';
const isNameStart = (c: string) =>
  (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isNamePart = (c: string) => isNameStart(c) || isDigit(c);

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  '"': '"',
  "'": "'",
  '\\': '\\',
};

/** Each opening quote and the quote that closes it; curly ones too. */
const CLOSING: Record<string, string> = {
  '"': '"',
  "'": "'",
  '\u201c': '\u201d',
};

/** A text in quotes from `at`: its words, where it ends, whether closed. */
function readText(source: string, at: number): Token {
  const quote = CLOSING[source[at] ?? '"'] ?? '"';
  let value = '';
  let i = at + 1;
  while (i < source.length && source[i] !== quote) {
    const c = source[i] ?? '';
    if (c === '\\' && i + 1 < source.length) {
      const next = source[i + 1] ?? '';
      value += ESCAPES[next] ?? next;
      i += 2;
    } else {
      value += c;
      i += 1;
    }
  }
  const closed = i < source.length;
  return { kind: 'text', value, at, end: closed ? i + 1 : i, closed };
}

/** A number from `at`: digits, then a point and more digits. */
function readNumber(source: string, at: number): Token {
  let i = at;
  while (i < source.length && isDigit(source[i] ?? '')) i += 1;
  if (source[i] === '.' && isDigit(source[i + 1] ?? '')) {
    i += 1;
    while (i < source.length && isDigit(source[i] ?? '')) i += 1;
  }
  return { kind: 'number', value: Number(source.slice(at, i)), at, end: i };
}

/** The token that starts at `i`, a character that is no space. */
function readToken(source: string, i: number): Token {
  const c = source[i] ?? '';
  if (Object.hasOwn(CLOSING, c)) return readText(source, i);
  // `.5` reads as 0.5.
  if (isDigit(c) || (c === '.' && isDigit(source[i + 1] ?? ''))) {
    return readNumber(source, i);
  }
  if (isNameStart(c)) {
    let end = i + 1;
    while (end < source.length && isNamePart(source[end] ?? '')) end += 1;
    return { kind: 'name', value: source.slice(i, end), at: i, end };
  }
  const symbol = SYMBOLS.find((s) => source.startsWith(s, i));
  if (!symbol) throw new FormulaError(`A formula can't use “${c}” here.`, i);
  return { kind: 'symbol', value: symbol, at: i, end: i + symbol.length };
}

const SPACES = new Set([' ', '\n', '\t', '\r']);

/** `source` as tokens. Throws on a character no formula uses. */
export function tokenize(source: string): Token[] {
  if (source.length > MAX_FORMULA_LENGTH) {
    throw new FormulaError(
      `A formula has at most ${MAX_FORMULA_LENGTH.toLocaleString('en')} characters.`,
      MAX_FORMULA_LENGTH,
    );
  }
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    if (SPACES.has(source[i] ?? '')) {
      i += 1;
      continue;
    }
    const token = readToken(source, i);
    tokens.push(token);
    // Every pass moves on by at least one character.
    i = Math.max(token.end, i + 1);
  }
  return tokens;
}

const COMPARES = new Set(['==', '!=', '<', '<=', '>', '>=']);

/** What a token reads as in an error: `“)”`, `the end`. */
const shown = (token: Token | undefined) =>
  token === undefined
    ? 'the end'
    : token.kind === 'text'
      ? `“"${token.value}"”`
      : `“${String(token.value)}”`;

class Parser {
  readonly #tokens: Token[];
  readonly #length: number;
  #at = 0;
  #depth = 0;

  constructor(tokens: Token[], length: number) {
    this.#tokens = tokens;
    this.#length = length;
  }

  #peek(): Token | undefined {
    return this.#tokens[this.#at];
  }

  #where(): number {
    return this.#peek()?.at ?? this.#length;
  }

  #isSymbol(value: string): boolean {
    const token = this.#peek();
    return token?.kind === 'symbol' && token.value === value;
  }

  #isWord(value: string): boolean {
    const token = this.#peek();
    return token?.kind === 'name' && token.value === value;
  }

  #take(): Token | undefined {
    const token = this.#peek();
    if (token) this.#at += 1;
    return token;
  }

  #nested<T>(read: () => T): T {
    this.#depth += 1;
    if (this.#depth > MAX_DEPTH) {
      throw new FormulaError(
        `This formula nests more than ${MAX_DEPTH} deep. Split it up.`,
        this.#where(),
      );
    }
    try {
      return read();
    } finally {
      this.#depth -= 1;
    }
  }

  parse(): FormulaNode {
    if (this.#tokens.length === 0) {
      throw new FormulaError('Write a formula, like prop("Price") * 2.', 0);
    }
    const node = this.#expression();
    const left = this.#peek();
    if (left) {
      const hint =
        left.kind === 'symbol' && left.value === ')'
          ? ' It closes a bracket that was never opened.'
          : ' Join the parts with an operator like + or and.';
      throw new FormulaError(
        `Ariadne didn't expect ${shown(left)} here.${hint}`,
        left.at,
      );
    }
    return node;
  }

  #expression(): FormulaNode {
    return this.#nested(() => {
      const test = this.#or();
      if (!this.#isSymbol('?')) return test;
      const at = this.#take()?.at ?? 0;
      const then = this.#expression();
      if (!this.#isSymbol(':')) {
        throw new FormulaError(
          'A “?” needs a “:” too: test ? when true : when false.',
          this.#where(),
        );
      }
      this.#take();
      const otherwise = this.#expression();
      return { kind: 'choose', test, then, otherwise, at };
    });
  }

  #or(): FormulaNode {
    let left = this.#and();
    while (this.#isSymbol('||') || this.#isWord('or')) {
      const at = this.#take()?.at ?? 0;
      const right = this.#nested(() => this.#and());
      left = { kind: 'binary', op: 'or', left, right, at };
    }
    return left;
  }

  #and(): FormulaNode {
    let left = this.#not();
    while (this.#isSymbol('&&') || this.#isWord('and')) {
      const at = this.#take()?.at ?? 0;
      const right = this.#nested(() => this.#not());
      left = { kind: 'binary', op: 'and', left, right, at };
    }
    return left;
  }

  #not(): FormulaNode {
    if (this.#isSymbol('!') || this.#isWord('not')) {
      const at = this.#take()?.at ?? 0;
      const arg = this.#nested(() => this.#not());
      return { kind: 'not', arg, at };
    }
    return this.#compare();
  }

  #compare(): FormulaNode {
    const left = this.#sum();
    const token = this.#peek();
    if (token?.kind === 'symbol' && token.value === '=') {
      throw new FormulaError('Compare with == (two equals signs).', token.at);
    }
    if (token?.kind !== 'symbol' || !COMPARES.has(token.value)) return left;
    this.#take();
    const right = this.#nested(() => this.#sum());
    const next = this.#peek();
    if (next?.kind === 'symbol' && COMPARES.has(next.value)) {
      throw new FormulaError(
        'Compare two things at a time, and join comparisons with and.',
        next.at,
      );
    }
    const op = token.value as BinaryOp;
    return { kind: 'binary', op, left, right, at: token.at };
  }

  #sum(): FormulaNode {
    let left = this.#product();
    while (this.#isSymbol('+') || this.#isSymbol('-')) {
      const token = this.#take();
      const right = this.#nested(() => this.#product());
      const op = token?.value === '-' ? '-' : '+';
      left = { kind: 'binary', op, left, right, at: token?.at ?? 0 };
    }
    return left;
  }

  #product(): FormulaNode {
    let left = this.#negate();
    while (this.#isSymbol('*') || this.#isSymbol('/') || this.#isSymbol('%')) {
      const token = this.#take();
      const right = this.#nested(() => this.#negate());
      const op = (token?.value ?? '*') as BinaryOp;
      left = { kind: 'binary', op, left, right, at: token?.at ?? 0 };
    }
    return left;
  }

  #negate(): FormulaNode {
    if (this.#isSymbol('-')) {
      const at = this.#take()?.at ?? 0;
      const arg = this.#nested(() => this.#negate());
      return { kind: 'negate', arg, at };
    }
    if (this.#isSymbol('+')) {
      this.#take();
      return this.#nested(() => this.#negate());
    }
    return this.#power();
  }

  #power(): FormulaNode {
    const base = this.#primary();
    if (!this.#isSymbol('^')) return base;
    const at = this.#take()?.at ?? 0;
    // Right to left: 2 ^ 3 ^ 2 is 2 ^ 9.
    const exponent = this.#nested(() => this.#negate());
    return { kind: 'binary', op: '^', left: base, right: exponent, at };
  }

  #primary(): FormulaNode {
    const token = this.#take();
    if (!token) {
      throw new FormulaError(
        'The formula stops too soon: something is missing at the end.',
        this.#length,
      );
    }
    switch (token.kind) {
      case 'number':
        return { kind: 'number', value: token.value, at: token.at };
      case 'text':
        if (!token.closed) {
          throw new FormulaError(
            'A text is missing its closing quote (").',
            token.at,
          );
        }
        return { kind: 'text', value: token.value, at: token.at };
      case 'name':
        return this.#named(token);
      case 'symbol':
        if (token.value === '(') {
          const inner = this.#expression();
          this.#close(token.at, 'bracket');
          return inner;
        }
        throw new FormulaError(
          `Ariadne didn't expect ${shown(token)} here.`,
          token.at,
        );
    }
  }

  /** A closing bracket for one opened at `opened`. */
  #close(opened: number, what: string): void {
    if (this.#isSymbol(')')) {
      this.#take();
      return;
    }
    const next = this.#peek();
    throw new FormulaError(
      next
        ? `Ariadne expected a “)” to close the ${what} opened at character ${opened + 1}, not ${shown(next)}.`
        : `The ${what} opened at character ${opened + 1} is missing its closing “)”.`,
      next?.at ?? this.#length,
    );
  }

  #named(token: Token & { kind: 'name' }): FormulaNode {
    const lower = token.value.toLowerCase();
    if (!this.#isSymbol('(')) {
      if (lower === 'true' || lower === 'false') {
        return { kind: 'checkbox', value: lower === 'true', at: token.at };
      }
      throw new FormulaError(
        `${token.value} needs brackets: ${token.value}(…). To read a property, write prop("${token.value}").`,
        token.at,
      );
    }
    this.#take();
    const args: FormulaNode[] = [];
    if (!this.#isSymbol(')')) {
      args.push(this.#expression());
      while (this.#isSymbol(',')) {
        this.#take();
        args.push(this.#expression());
      }
    }
    this.#close(token.at, `${token.value}(`);
    if (lower === 'prop') {
      const [name] = args;
      if (args.length !== 1 || name?.kind !== 'text') {
        throw new FormulaError(
          'prop takes a property’s name in quotes, like prop("Price").',
          token.at,
        );
      }
      return { kind: 'prop', name: name.value, at: token.at };
    }
    return { kind: 'call', name: token.value, args, at: token.at };
  }
}

/** `source` as a tree. Throws a `FormulaError` saying what is wrong. */
export function parseFormula(source: string): FormulaNode {
  return new Parser(tokenize(source), source.length).parse();
}
