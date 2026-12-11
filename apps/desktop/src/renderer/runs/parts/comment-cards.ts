import type { RunComment } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { createCommentForm, type CommentForm } from './comment-form.ts';
import type { DiffFile } from './diff-file.ts';
import { locate, placeUnder, SLOT } from './diff-slots.ts';
import { commentPlaceLabel, type RunComments } from './run-comments.ts';

export interface CommentCards {
  /** Draws each draft under its last line, leaving forms being typed in. */
  draw(): void;
  /** Opens the form to change a comment, or focuses the one open. */
  edit(comment: RunComment): void;
  /** The field of an edit not saved yet, if any. */
  unsaved(): HTMLElement | undefined;
}

interface CommentCardsOptions {
  files: readonly DiffFile[];
  comments: RunComments;
  onError(error: unknown): void;
}

const cardOf = (file: DiffFile, id: string) =>
  file.code.querySelector<HTMLElement>(`[data-comment="${CSS.escape(id)}"]`);

/** Draft comments in the diff, each with Edit and Delete. */
export function createCommentCards({
  files,
  comments,
  onError,
}: CommentCardsOptions): CommentCards {
  /** Forms changing comments, by comment id. */
  const editing = new Map<string, CommentForm>();

  function card(comment: RunComment): HTMLElement {
    const where = commentPlaceLabel(comment);
    const edit = button('Edit', () => openEdit(comment), {
      className: 'small quiet',
    });
    edit.setAttribute('aria-label', `Edit the comment on ${where}`);
    const remove = button('Delete', () => removeCard(comment), {
      className: 'small quiet danger',
    });
    remove.setAttribute('aria-label', `Delete the comment on ${where}`);
    const element = el(
      'div',
      { className: `${SLOT} diff-comment` },
      el('p', { className: 'diff-comment-where', textContent: where }),
      el('p', { className: 'diff-comment-text', textContent: comment.text }),
      el('div', { className: 'diff-comment-actions' }, edit, remove),
    );
    element.dataset.comment = comment.id;
    element.setAttribute('role', 'note');
    element.setAttribute('aria-label', `Comment on ${where}`);
    return element;
  }

  function draw(): void {
    const drafts = comments.drafts();
    // A comment deleted meanwhile, here or in another window, takes its form.
    for (const [id, form] of editing)
      if (!drafts.some((comment) => comment.id === id)) {
        form.element.remove();
        editing.delete(id);
      }
    for (const file of files)
      for (const shown of file.code.querySelectorAll('.diff-comment'))
        shown.remove();
    for (const comment of drafts) {
      const at = editing.has(comment.id) ? undefined : locate(files, comment);
      if (at) placeUnder(files[at.file]!, at.index, card(comment));
    }
  }

  function openEdit(comment: RunComment): void {
    const at = locate(files, comment);
    const open = editing.get(comment.id);
    if (open || !at) {
      open?.input.focus();
      return;
    }
    const file = files[at.file]!;
    const done = (form: CommentForm) => {
      editing.delete(comment.id);
      const hadFocus = form.element.contains(document.activeElement);
      form.element.remove();
      draw();
      if (hadFocus) cardOf(file, comment.id)?.querySelector('button')?.focus();
    };
    const form: CommentForm = createCommentForm({
      label: `Edit the comment on ${commentPlaceLabel(comment)}`,
      text: comment.text,
      action: 'Save',
      save: async (text) => {
        await comments.edit(comment.id, text);
        done(form);
      },
      cancel: () => done(form),
      onError,
    });
    form.element.classList.add(SLOT);
    editing.set(comment.id, form);
    const shown = cardOf(file, comment.id);
    if (shown) shown.replaceWith(form.element);
    else placeUnder(file, at.index, form.element);
    form.input.focus();
  }

  /** Deletes a comment; the keyboard moves to the next card, or the lines. */
  function removeCard(comment: RunComment): void {
    const at = locate(files, comment);
    const drafts = comments.drafts();
    const next = drafts[drafts.findIndex((each) => each.id === comment.id) + 1];
    void comments
      .remove(comment.id)
      .then(() => {
        const file = at && files[at.file];
        if (!file) return;
        const card = next && cardOf(file, next.id);
        (card?.querySelector('button') ?? file.code).focus({
          preventScroll: true,
        });
      })
      .catch(onError);
  }

  return {
    draw,
    edit: openEdit,
    unsaved: () => [...editing.values()].find((form) => form.typed())?.input,
  };
}
