import type { RunComment } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import {
  selectedRange,
  selectionPlace,
  type LineSelection,
} from '../state/line-selection.ts';
import { createCommentCards } from './comment-cards.ts';
import { createCommentForm, type CommentForm } from './comment-form.ts';
import type { DiffFile } from './diff-file.ts';
import { locate, placeUnder, SLOT } from './diff-slots.ts';
import { listenForPicks } from './line-picks.ts';
import { commentPlaceLabel, type RunComments } from './run-comments.ts';
import { didAction } from '../../tips/actions.ts';

/** Comments on the lines of a drawn diff, and picking lines for new ones. */
export interface LineComments {
  /** Draws the run's draft comments under their lines again. */
  draw(): void;
  /** Goes to a comment's line, opening its file; with `edit`, its form too. */
  reveal(id: string, edit?: boolean): void;
  /** Moves the keyboard to the next (1) or previous (-1) file. */
  moveFile(step: 1 | -1): void;
  /** Whether a comment's line is among the lines drawn. */
  shows(comment: RunComment): boolean;
  /** The field of a comment being written and not saved, if any. */
  unsaved(): HTMLElement | undefined;
  /** The diff is replaced or the view left: stop listening. */
  dispose(): void;
}

interface LineCommentsOptions {
  files: readonly DiffFile[];
  comments: RunComments;
  onError(error: unknown): void;
}

/**
 * Lets the user comment on lines of a run's changes (see `listenForPicks`
 * for how lines are picked) and shows the draft comments under their last
 * line, to edit or delete.
 */
export function attachLineComments(options: LineCommentsOptions): LineComments {
  const { files, comments, onError } = options;
  const status = el('p', { className: 'visually-hidden' });
  status.setAttribute('role', 'status');
  files[0]?.element.before(status);
  const cards = createCommentCards(options);
  let selection: LineSelection | undefined;
  /** The form for a new comment, with the lines it is for. */
  let writing: { form: CommentForm; selection: LineSelection } | undefined;
  const pickButton = button('Comment', () => openForm(), {
    className: `small ${SLOT} diff-comment-pick`,
  });

  function select(next: LineSelection | undefined, announce = false): void {
    selection = next;
    for (const file of files)
      for (const row of file.code.querySelectorAll('.is-picked'))
        row.classList.remove('is-picked', 'is-cursor');
    pickButton.remove();
    if (!next) return;
    const file = files[next.file]!;
    const [start, end] = selectedRange(next);
    for (let at = start; at <= end; at += 1)
      file.rows[at]!.classList.add('is-picked');
    file.rows[next.focus]!.classList.add('is-cursor');
    if (!announce) return;
    file.rows[next.focus]!.scrollIntoView({ block: 'nearest' });
    const where = commentPlaceLabel(selectionPlace(file.part, next));
    status.textContent = `${where}: ${file.part.lines[next.focus]!.text}`;
  }

  function openForm(): void {
    pickButton.remove();
    if (!selection) return;
    // Never throw away a comment being written: finish that one first.
    if (writing?.form.typed()) {
      writing.form.input.focus();
      return;
    }
    writing?.form.element.remove();
    const picked = selection;
    const file = files[picked.file]!;
    const place = selectionPlace(file.part, picked);
    const form: CommentForm = createCommentForm({
      label: `Comment on ${commentPlaceLabel(place)}`,
      action: 'Comment',
      save: async (text) => {
        await comments.add(place, text);
        didAction('run-line-commented');
        closeForm(form);
      },
      cancel: () => closeForm(form),
      onError,
    });
    form.element.classList.add(SLOT);
    writing = { form, selection: picked };
    placeUnder(file, selectedRange(picked)[1], form.element);
    form.input.focus();
  }

  /** Closes the new comment's form, giving the keyboard back to its file. */
  function closeForm(form: CommentForm): void {
    if (writing?.form !== form) return;
    const file = files[writing.selection.file]!;
    writing = undefined;
    const hadFocus = form.element.contains(document.activeElement);
    form.element.remove();
    if (hadFocus) file.code.focus({ preventScroll: true });
  }

  const listening = new AbortController();
  listenForPicks({
    files,
    select,
    current: () => selection,
    openForm,
    pickButton,
    signal: listening.signal,
  });

  return {
    // A form being typed in stays where it is: moving it would take
    // the keyboard away from it.
    draw: cards.draw,
    reveal(id, edit = false) {
      const comment = comments.drafts().find((each) => each.id === id);
      const at = comment && locate(files, comment);
      if (!comment || !at) return;
      const file = files[at.file]!;
      file.element.open = true;
      if (edit) {
        cards.edit(comment);
        return;
      }
      select({ file: at.file, anchor: at.index, focus: at.index }, true);
      file.code.focus({ preventScroll: true });
    },
    moveFile(step) {
      const now = files.findIndex((file) =>
        file.element.contains(document.activeElement),
      );
      const next = now < 0 ? (step > 0 ? 0 : files.length - 1) : now + step;
      const file = files[next];
      if (!file) return;
      file.element.open = true;
      file.summary.scrollIntoView({ block: 'start' });
      file.summary.focus();
      status.textContent = `${file.part.path}, file ${next + 1} of ${files.length}`;
    },
    shows: (comment) => locate(files, comment) !== undefined,
    unsaved: () =>
      writing?.form.typed() ? writing.form.input : cards.unsaved(),
    dispose() {
      listening.abort();
    },
  };
}
