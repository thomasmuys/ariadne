import {
  findDiffLine,
  MAX_RUN_COMMENT_QUOTE_LINES,
  MAX_RUN_COMMENT_SPAN,
  splitDiff,
  type RunCommentLine,
} from '@ariadne/contracts';
import { RunError } from '../run-error.ts';

/** Longest quoted line; the rest of a minified line says nothing more. */
const MAX_QUOTED_LINE_CHARS = 400;

/** Where a comment goes, put in diff order, and the lines it quotes. */
export interface PlacedLines {
  from: RunCommentLine;
  to: RunCommentLine;
  /** Where `to` is among the file's diff lines. */
  diffIndex: number;
  quote: string;
}

/**
 * Finds a comment's lines in a run's diff and quotes them as `git diff`
 * printed them. `from` and `to` may come in either order. Refuses lines
 * the diff does not show, so a comment always points at code the user saw.
 */
export function placeLines(
  diff: string,
  place: { path: string; from: RunCommentLine; to: RunCommentLine },
): PlacedLines {
  const part = splitDiff(diff).find((each) => each.path === place.path);
  if (!part)
    throw new RunError(
      `${place.path} is not among this run’s changes any more.`,
    );
  const a = findDiffLine(part, place.from);
  const b = findDiffLine(part, place.to);
  if (a < 0 || b < 0)
    throw new RunError(
      `Those lines are not in the changes to ${place.path} any more.`,
    );
  const [start, end] = a <= b ? [a, b] : [b, a];
  if (end - start >= MAX_RUN_COMMENT_SPAN)
    throw new RunError(
      `A comment can cover at most ${MAX_RUN_COMMENT_SPAN} lines.`,
    );
  const lines = part.lines
    .slice(start, end + 1)
    .filter((line) => line.kind !== 'meta')
    .map((line) => line.text.slice(0, MAX_QUOTED_LINE_CHARS));
  // A long range keeps its start and its end, often the line that matters.
  const half = MAX_RUN_COMMENT_QUOTE_LINES / 2;
  const kept =
    lines.length <= MAX_RUN_COMMENT_QUOTE_LINES
      ? lines
      : [
          ...lines.slice(0, half),
          `… ${lines.length - 2 * half} more lines`,
          ...lines.slice(-half),
        ];
  return {
    from: a <= b ? place.from : place.to,
    to: a <= b ? place.to : place.from,
    diffIndex: end,
    quote: kept.join('\n'),
  };
}
