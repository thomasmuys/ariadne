import type { DiffLine, DiffPart } from '@ariadne/contracts';
import { el } from '../../dom.ts';

/** Most lines of one file's diff drawn; the rest is summed up. */
export const MAX_DIFF_LINES = 3_000;

/** A diff line with its numbers before and after, knowing its index. */
function drawRow(line: DiffLine, index: number): HTMLElement {
  const row = el(
    'div',
    { className: `diff-row diff-${line.kind}` },
    el('span', {
      className: 'diff-num',
      textContent: line.old === null ? '' : String(line.old),
    }),
    el('span', {
      className: 'diff-num',
      textContent: line.new === null ? '' : String(line.new),
    }),
    el('span', { className: 'diff-code', textContent: line.text || ' ' }),
  );
  row.dataset.index = String(index);
  return row;
}

/** One file of a run's diff as drawn: its box, header and line rows. */
export interface DiffFile {
  readonly part: DiffPart;
  readonly element: HTMLDetailsElement;
  readonly summary: HTMLElement;
  /** The rows' box: it scrolls sideways and takes the keyboard. */
  readonly code: HTMLElement;
  /** One row per line drawn, by its index in `part.lines`. */
  readonly rows: readonly HTMLElement[];
}

/**
 * Draws one file's diff: each line with its numbers before and after, in a
 * box that opens and closes. `counts` says what changed, as `+3 −1`.
 */
export function drawDiffFile(
  part: DiffPart,
  counts: string,
  open: boolean,
): DiffFile {
  const lines = part.lines.slice(0, MAX_DIFF_LINES);
  const rows = lines.map(drawRow);
  const inner = el('div', { className: 'diff-rows' }, ...rows);
  if (part.lines.length > lines.length)
    inner.append(
      el('div', {
        className: 'diff-row diff-meta',
        textContent: `… ${part.lines.length - lines.length} more lines`,
      }),
    );
  const code = el('div', { className: 'run-diff' }, inner);
  const summary = el(
    'summary',
    {},
    el('code', { textContent: part.path }),
    el('span', { className: 'run-file-change', textContent: counts }),
  );
  const element = el(
    'details',
    { className: 'run-diff-file', open },
    summary,
    code,
  );
  return { part, element, summary, code, rows };
}
