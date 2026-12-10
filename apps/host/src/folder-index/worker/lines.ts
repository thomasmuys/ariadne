import type { TextMark } from '@ariadne/contracts';

/** Longest part of a line a hit shows; minified files have huge lines. */
export const MAX_LINE_CHARS = 240;
/** How much of a long line is shown before its first match. */
const BEFORE_MATCH_CHARS = 60;
/** Most matches marked in one line. */
const MAX_MARKS = 20;

/** A line that holds the query. */
export interface FoundLine {
  /** Counted from 1. */
  line: number;
  text: string;
  marks: TextMark[];
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A long line cut to `MAX_LINE_CHARS` around its first match, with the
 * marks that still fall inside.
 */
function shown(text: string, marks: TextMark[]): Omit<FoundLine, 'line'> {
  if (text.length <= MAX_LINE_CHARS) return { text, marks };
  const from = Math.max(0, (marks[0]?.start ?? 0) - BEFORE_MATCH_CHARS);
  const to = from + MAX_LINE_CHARS;
  return {
    text: text.slice(from, to),
    marks: marks
      .filter((mark) => mark.end <= to)
      .map((mark) => ({ start: mark.start - from, end: mark.end - from })),
  };
}

/**
 * The first `max` lines of `text` that hold `query`, ignoring case, and
 * whether more do. The query is matched as written: a literal, never a
 * pattern, so any text takes linear time.
 */
export function findLines(
  text: string,
  query: string,
  max: number,
): { lines: FoundLine[]; more: boolean } {
  const pattern = new RegExp(escape(query), 'giu');
  const lines: FoundLine[] = [];
  let start = 0;
  for (let number = 1; start <= text.length; number++) {
    const newline = text.indexOf('\n', start);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(start, end).replace(/\r$/, '');
    start = end + 1;
    const marks: TextMark[] = [];
    pattern.lastIndex = 0;
    for (let match = pattern.exec(line); match; match = pattern.exec(line)) {
      marks.push({ start: match.index, end: match.index + match[0].length });
      if (marks.length >= MAX_MARKS) break;
    }
    if (marks.length === 0) continue;
    if (lines.length === max) return { lines, more: true };
    lines.push({ line: number, ...shown(line, marks) });
  }
  return { lines, more: false };
}
