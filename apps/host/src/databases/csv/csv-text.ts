import {
  MAX_CSV_CELL,
  MAX_CSV_ROWS,
  MAX_DATABASE_PROPERTIES,
} from '@ariadne/contracts';

/*
 * CSV text in and out (#914), as RFC 4180 has it: fields split by a comma
 * (or the semicolon or tab the header uses most), quoted with " when they
 * hold one, a quote doubled inside. The text is untrusted: one pass over
 * it, each step moving on, every size capped.
 */

/** Most columns kept: the title and a database's most properties. */
const MAX_COLUMNS = MAX_DATABASE_PROPERTIES + 1;

const DELIMITERS = [',', ';', '\t'] as const;

/** What a CSV file holds: its header, its rows, and how many it left out. */
export interface CsvTable {
  header: string[];
  rows: string[][];
  /** Rows past `MAX_CSV_ROWS`, counted but not kept. */
  leftOut: number;
}

/** The delimiter the first line uses most outside quotes; a comma if none. */
function delimiterOf(text: string): string {
  const counts = new Map<string, number>();
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && (DELIMITERS as readonly string[]).includes(char)) {
      counts.set(char, (counts.get(char) ?? 0) + 1);
    }
  }
  let best = ',';
  for (const delimiter of DELIMITERS) {
    if ((counts.get(delimiter) ?? 0) > (counts.get(best) ?? 0)) {
      best = delimiter;
    }
  }
  return best;
}

/** Reads CSV `text`: its first line is the header. Blank lines are skipped. */
export function parseCsv(text: string): CsvTable {
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  const delimiter = delimiterOf(body);
  const lines: string[][] = [];
  let leftOut = 0;
  let line: string[] = [];
  let field = '';
  let quoted = false;
  /** Whether the line has anything: a quote or a character. */
  let started = false;
  /** Whether the field has begun: a quote or a character. */
  let fieldStarted = false;
  const endField = () => {
    if (line.length < MAX_COLUMNS) line.push(unguarded(field));
    field = '';
    fieldStarted = false;
  };
  const endLine = () => {
    if (started || line.length > 0) {
      endField();
      if (lines.length <= MAX_CSV_ROWS) lines.push(line);
      else leftOut++;
    }
    line = [];
    started = false;
  };
  const add = (char: string) => {
    if (field.length < MAX_CSV_CELL) field += char;
  };
  for (let i = 0; i < body.length; i++) {
    const char = body[i]!;
    if (quoted) {
      if (char !== '"') add(char);
      else if (body[i + 1] === '"') {
        add('"');
        i++;
      } else quoted = false;
      continue;
    }
    // A quote opens a quoted field only at its start; inside one (27"
    // screen) it is just a character.
    if (char === '"' && field === '' && !fieldStarted) {
      quoted = started = fieldStarted = true;
    } else if (char === delimiter) {
      started = true;
      endField();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && body[i + 1] === '\n') i++;
      endLine();
    } else {
      started = fieldStarted = true;
      add(char);
    }
  }
  endLine();
  const [header = [], ...rows] = lines;
  return { header, rows, leftOut };
}

/** Characters a spreadsheet reads as the start of a formula. */
const FORMULA_START = new Set(['=', '+', '-', '@', '\t', '\r']);

const isNumber = (text: string) =>
  text.trim() !== '' && Number.isFinite(Number(text));

/**
 * `text` safe to open in a spreadsheet: one that would start a formula
 * gets a ' before it (numbers such as -5 stay as they are), and so does
 * one that already starts with ' and a formula character, so `unguarded`
 * gives it back whole.
 */
function guarded(text: string): string {
  const formula = FORMULA_START.has(text[0] ?? '') && !isNumber(text);
  return formula || (text.startsWith("'") && FORMULA_START.has(text[1] ?? ''))
    ? `'${text}`
    : text;
}

/** `guarded` taken back, so an export imports as it was. */
function unguarded(text: string): string {
  const guard =
    FORMULA_START.has(text[1] ?? '') ||
    (text[1] === "'" && FORMULA_START.has(text[2] ?? ''));
  return text.startsWith("'") && guard ? text.slice(1) : text;
}

/** One field, quoted when it must be. */
function fieldText(value: string): string {
  const text = guarded(value);
  return /[",\r\n]/.test(text) || text !== text.trim()
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}

/** `rows` as CSV text, lines ending in CRLF as RFC 4180 has them. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(fieldText).join(',')).join('\r\n') + '\r\n';
}
