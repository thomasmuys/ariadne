/* The line patterns the parser reads blocks by. */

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

/** Whether a line starts a block other than a paragraph. */
export function startsBlock(line: string): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    ITEM.test(line) ||
    QUOTE.test(line) ||
    DETAILS_OPEN.test(line)
  );
}
