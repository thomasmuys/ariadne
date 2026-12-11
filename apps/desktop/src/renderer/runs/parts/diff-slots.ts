import { findDiffLine, type RunComment } from '@ariadne/contracts';
import type { DiffFile } from './diff-file.ts';

/** What sits under a row: comment cards, forms and the Comment button. */
export const SLOT = 'diff-slot';

/** A line of a file drawn: the file's index and the line's index in it. */
export interface DrawnLine {
  file: number;
  index: number;
}

/** Puts `node` under row `index` of `file`, after what is already there. */
export function placeUnder(
  file: DiffFile,
  index: number,
  node: HTMLElement,
): void {
  let after: Element = file.rows[index]!;
  while (after.nextElementSibling?.classList.contains(SLOT))
    after = after.nextElementSibling;
  after.after(node);
}

/** Where `comment` sits in the files drawn: its file and its last line. */
export function locate(
  files: readonly DiffFile[],
  comment: Pick<RunComment, 'path' | 'to'>,
): DrawnLine | undefined {
  const file = files.findIndex((each) => each.part.path === comment.path);
  if (file < 0) return undefined;
  const index = findDiffLine(files[file]!.part, comment.to);
  return index < 0 || index >= files[file]!.rows.length
    ? undefined
    : { file, index };
}

/** The row a DOM node is in, inside one of `files`. */
export function rowAt(
  files: readonly DiffFile[],
  node: Node | null,
): DrawnLine | undefined {
  const row = (node instanceof Element ? node : node?.parentElement)?.closest(
    '.diff-row',
  );
  if (!(row instanceof HTMLElement) || row.dataset.index === undefined)
    return undefined;
  const file = files.findIndex((each) => each.code.contains(row));
  return file < 0 ? undefined : { file, index: Number(row.dataset.index) };
}
