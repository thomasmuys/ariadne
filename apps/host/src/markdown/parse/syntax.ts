/* The line patterns the parser reads blocks by. */

import { opensMath } from '../math.ts';

export const LINE_BREAK = /\r\n?|\n|\u2028|\u2029/;
export const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
export const HEADING = /^(#{1,6})[ \t]+(.*)$/;
export const ITEM = /^\s*([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
export const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
export const QUOTE = /^\s*>/;
/** A to-do item's box, after its `- `: `[ ]` or `[x]`. */
export const TODO = /^\[([ xX])\](?:[ \t]+(.*))?$/;
/** `<details>` or `<details open>`, alone or before its `<summary>`. */
export const DETAILS_OPEN = /^\s*<details(?:\s+open(?:="[^"]{0,20}")?)?\s*>/i;
export const CALLOUT = /^\[!(note|tip|important|warning|caution)\]\s*$/i;

/** Whether `line` ends a code block opened with `marker`. */
export function closesFence(marker: string, line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.length >= marker.length &&
    [...trimmed].every((char) => char === marker[0])
  );
}

/*
 * Columns are HTML comments alone on their lines (see columns.ts).
 */

/** What an HTML comment alone on its line says, trimmed, or undefined. */
function commentText(line: string): string | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('<!--') || !trimmed.endsWith('-->')) return undefined;
  if (trimmed.length < 7) return undefined;
  return trimmed.slice(4, -3).trim().toLowerCase();
}

export function opensColumns(line: string): boolean {
  return commentText(line) === 'columns';
}

export function closesColumns(line: string): boolean {
  return commentText(line) === '/columns';
}

/**
 * A `<!-- column -->` line: undefined when it is not one, else the width it
 * gives as a share of the row (null for none).
 */
export function columnMark(line: string): number | null | undefined {
  const text = commentText(line);
  if (text === undefined) return undefined;
  if (text === 'column') return null;
  const match = /^column\s+(\d{1,3}(?:\.\d{1,2})?)\s*%$/.exec(text);
  if (!match) return undefined;
  const percent = Number(match[1]);
  return percent > 0 && percent <= 100 ? percent / 100 : null;
}

/** Whether `line` is one of the column comments, which end a paragraph. */
export function isColumnLine(line: string): boolean {
  return (
    opensColumns(line) || closesColumns(line) || columnMark(line) !== undefined
  );
}

/** Whether a line starts a block other than a paragraph. */
export function startsBlock(line: string): boolean {
  return (
    FENCE.test(line) ||
    opensMath(line) ||
    HEADING.test(line) ||
    ITEM.test(line) ||
    QUOTE.test(line) ||
    DETAILS_OPEN.test(line) ||
    isColumnLine(line)
  );
}
