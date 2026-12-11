import {
  commentable,
  edgeLine,
  stepLine,
  type LineSelection,
} from '../state/line-selection.ts';
import type { DiffFile } from './diff-file.ts';
import { placeUnder, rowAt, SLOT } from './diff-slots.ts';

/** What picking lines needs of the comments on a diff. */
export interface PickOptions {
  files: readonly DiffFile[];
  /** Picks lines; with `announce`, says so and scrolls them into view. */
  select(next: LineSelection | undefined, announce?: boolean): void;
  current(): LineSelection | undefined;
  /** Opens the form for a new comment on the lines picked. */
  openForm(): void;
  /** Offers Comment under lines picked by selecting their code. */
  pickButton: HTMLButtonElement;
  /** Ends the listening, when the diff is replaced. */
  signal: AbortSignal;
}

/**
 * Picking lines in each file: press a line's number (drag over several, or
 * Shift+click to extend), select code with the mouse, or use the keyboard
 * in a file's lines.
 */
export function listenForPicks(options: PickOptions): void {
  const { files, signal } = options;
  let dragging = false;
  files.forEach((file, index) => {
    file.code.tabIndex = 0;
    file.code.setAttribute('role', 'group');
    file.code.setAttribute(
      'aria-label',
      `Changes to ${file.part.path}. Up and Down pick a line, Shift extends, Enter comments.`,
    );
    file.code.classList.add('diff-commentable');
    file.code.addEventListener('mousedown', (event) => {
      if (pressGutter(options, index, event)) dragging = true;
    });
    file.code.addEventListener('mouseover', (event) => {
      if (!dragging || (event.buttons & 1) === 0) return;
      const at = rowAt(files, event.target as Node);
      const now = options.current();
      if (at?.file === index && now?.file === index)
        if (commentable(file.part, at.index))
          options.select({ ...now, focus: at.index });
    });
    file.code.addEventListener('mouseup', (event) => {
      // A press on a comment, a form or Comment itself picks nothing.
      const target = event.target as Element;
      if (!dragging && !target.closest(`.${SLOT}`))
        pickFromText(options, index);
    });
    file.code.addEventListener('keydown', (event) => {
      pickByKey(options, index, event);
    });
  });
  document.addEventListener(
    'mouseup',
    () => {
      if (!dragging) return;
      dragging = false;
      options.openForm();
    },
    { signal },
  );
}

/**
 * Pressing a line's number picks it, or extends the pick with Shift. Says
 * whether it did, so a drag can go on from it.
 */
function pressGutter(
  options: PickOptions,
  fileIndex: number,
  event: MouseEvent,
): boolean {
  const target = event.target as HTMLElement;
  if (event.button !== 0 || !target.classList.contains('diff-num'))
    return false;
  const at = rowAt(options.files, target);
  const file = options.files[fileIndex]!;
  if (!at || !commentable(file.part, at.index)) return false;
  // Not a text selection: the press picks lines.
  event.preventDefault();
  const now = options.current();
  options.select(
    event.shiftKey && now?.file === fileIndex
      ? { ...now, focus: at.index }
      : { file: fileIndex, anchor: at.index, focus: at.index },
  );
  file.code.focus({ preventScroll: true });
  return true;
}

/** Code selected with the mouse picks its lines and offers Comment. */
function pickFromText(options: PickOptions, fileIndex: number): void {
  const text = getSelection();
  if (!text || text.isCollapsed) return;
  const { files } = options;
  const start = rowAt(files, text.anchorNode);
  const end = rowAt(files, text.focusNode);
  if (start?.file !== fileIndex || end?.file !== fileIndex) return;
  const file = files[fileIndex]!;
  const low = Math.min(start.index, end.index);
  const high = Math.max(start.index, end.index);
  const first = commentable(file.part, low)
    ? low
    : stepLine(file.part, low, 1, high + 1);
  const last = commentable(file.part, high)
    ? high
    : stepLine(file.part, high, -1, high + 1);
  if (!commentable(file.part, first) || first > last) return;
  options.select({ file: fileIndex, anchor: first, focus: last });
  placeUnder(file, last, options.pickButton);
}

/** Up and Down move, Shift extends, Home and End jump, Enter comments. */
function pickByKey(
  options: PickOptions,
  fileIndex: number,
  event: KeyboardEvent,
): void {
  const { part, rows, code } = options.files[fileIndex]!;
  // Ctrl+C copies; only plain keys on the lines themselves pick lines.
  if (event.target !== code || event.ctrlKey || event.metaKey || event.altKey)
    return;
  const now = options.current();
  const here = now?.file === fileIndex ? now : undefined;
  const limit = rows.length;
  const target = (): number | undefined => {
    switch (event.key) {
      case 'ArrowDown':
        return here
          ? stepLine(part, here.focus, 1, limit)
          : edgeLine(part, 'start', limit);
      case 'ArrowUp':
        return here
          ? stepLine(part, here.focus, -1, limit)
          : edgeLine(part, 'end', limit);
      case 'Home':
        return edgeLine(part, 'start', limit);
      case 'End':
        return edgeLine(part, 'end', limit);
      default:
        return undefined;
    }
  };
  const focus = target();
  if (focus !== undefined) {
    event.preventDefault();
    options.select(
      event.shiftKey && here
        ? { ...here, focus }
        : { file: fileIndex, anchor: focus, focus },
      true,
    );
    return;
  }
  commandKey(options, fileIndex, event, here);
}

/** Enter (or C) comments on the lines picked; Esc picks only the last one. */
function commandKey(
  options: PickOptions,
  fileIndex: number,
  event: KeyboardEvent,
  here: LineSelection | undefined,
): void {
  if (event.key === 'Enter' || event.key === 'c') {
    event.preventDefault();
    if (!here) {
      const { part, rows } = options.files[fileIndex]!;
      const first = edgeLine(part, 'start', rows.length);
      if (first === undefined) return;
      options.select({ file: fileIndex, anchor: first, focus: first }, true);
    }
    options.openForm();
  } else if (event.key === 'Escape' && here && here.anchor !== here.focus) {
    event.preventDefault();
    options.select({ ...here, anchor: here.focus }, true);
  }
}
