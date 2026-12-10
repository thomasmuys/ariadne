import * as Y from 'yjs';
import { type Budget, count } from './budget.ts';
import { text } from './inline.ts';
import { startsBlock } from './syntax.ts';

/* GitHub tables: a header row, a rule like `| --- | :-: |`, then rows. */

/**
 * A table row's cells, split on `|` that is not escaped. Leading and trailing
 * pipes are optional; `\|` is a pipe inside a cell.
 */
export function splitRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  const trimmed = line.trim();
  for (let i = 0; i < trimmed.length; i++) {
    const char = trimmed[i]!;
    if (char === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (char === '|') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  if (trimmed.startsWith('|')) cells.shift();
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) cells.pop();
  return cells.map((cell) => cell.trim());
}

/** The width of the table that starts at line `i`, if one does. */
export function tableStart(lines: string[], i: number): number | undefined {
  const head = lines[i];
  const rule = lines[i + 1];
  if (!head?.includes('|') || !rule?.includes('|')) return undefined;
  if (startsBlock(head) || !/^[\s|:-]+$/.test(rule)) return undefined;
  // A paragraph line ending in a break, not a row.
  if (head.trimEnd().endsWith('\\')) return undefined;
  const marks = splitRow(rule);
  if (marks.length === 0) return undefined;
  if (!marks.every((cell) => /^:?-+:?$/.test(cell))) return undefined;
  return splitRow(head).length === marks.length ? marks.length : undefined;
}

/** Whether line `i` is one more row of the table above it. */
export function continuesTable(lines: string[], i: number): boolean {
  const line = lines[i];
  return (
    line !== undefined &&
    line.includes('|') &&
    line.trim() !== '' &&
    !startsBlock(line)
  );
}

/** One row of a table. */
export interface RowSource {
  cells: string[];
  width: number;
  header: boolean;
}

/** A table row of `width` cells; missing cells are empty, extra ones dropped. */
export function tableRow(
  { cells, width, header }: RowSource,
  budget: Budget,
): Y.XmlElement {
  const row = new Y.XmlElement('tableRow');
  const out: Y.XmlElement[] = [];
  for (let i = 0; i < width; i++) {
    count(budget);
    const cell = new Y.XmlElement(header ? 'tableHeader' : 'tableCell');
    cell.insert(0, [cellParagraph(cells[i] ?? '')]);
    out.push(cell);
  }
  row.insert(0, out);
  return row;
}

/** A cell's text as a paragraph, with `<br>` as line breaks. */
function cellParagraph(source: string): Y.XmlElement {
  const element = new Y.XmlElement('paragraph');
  const children: (Y.XmlText | Y.XmlElement)[] = [];
  splitBreaks(source).forEach((part, index) => {
    if (index > 0) children.push(new Y.XmlElement('hardBreak'));
    if (part.trim()) children.push(...text(part.trim()));
  });
  if (children.length > 0) element.insert(0, children);
  return element;
}

/**
 * Splits a cell on `<br>`, except an escaped one (`\<br>`) or one inside a
 * code span. One pass: a backtick run closes only the code it opened.
 */
function splitBreaks(source: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let code = 0;
  let i = 0;
  while (i < source.length) {
    const char = source[i]!;
    if (char === '\\' && !code) {
      i += 2;
    } else if (char === '`') {
      let run = 0;
      while (source[i + run] === '`') run++;
      if (!code) code = run;
      else if (run === code) code = 0;
      i += run;
    } else if (!code && char === '<') {
      const tag = /^<br\s{0,5}\/?>/i.exec(source.slice(i, i + 12));
      if (tag) {
        parts.push(source.slice(start, i));
        i += tag[0].length;
        start = i;
      } else {
        i++;
      }
    } else {
      i++;
    }
  }
  parts.push(source.slice(start));
  return parts;
}
