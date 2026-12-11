import type { RunComment } from '@ariadne/contracts';
import { button, el, keepingFocus } from '../../dom.ts';
import { commentPlaceLabel, type RunComments } from './run-comments.ts';

export interface ReviewBar {
  readonly element: HTMLElement;
  /** Draws the comments again, keeping the button that has the keyboard. */
  render(): void;
}

interface ReviewBarOptions {
  comments: RunComments;
  /** Who the review goes to: Claude, Codex… */
  speaker(): string;
  /** Goes to a comment in the diff; with `edit`, opens its form. */
  reveal(id: string, edit?: boolean): void;
  /** Whether a comment's line is in the changes shown. */
  shows(comment: RunComment): boolean;
  /** Sends the review, with what is typed in the reply box. */
  send(): Promise<void>;
  onError(error: unknown): void;
}

/**
 * The review's comments above the diff: each draft with its file and lines,
 * Send review, and the comments sent earlier, folded away.
 */
export function createReviewBar(options: ReviewBarOptions): ReviewBar {
  const { comments } = options;
  const element = el('section', { className: 'run-comments' });
  element.setAttribute('aria-label', 'Review comments');

  function sentList(sent: readonly RunComment[]): HTMLDetailsElement {
    const list = el(
      'ol',
      { className: 'run-comments-list' },
      ...sent.map((comment) =>
        el(
          'li',
          { className: 'run-comment run-comment-sent' },
          el('span', {
            className: 'run-comment-place-sent',
            textContent: commentPlaceLabel(comment),
          }),
          el('p', { className: 'run-comment-text', textContent: comment.text }),
        ),
      ),
    );
    const folded = el(
      'details',
      { className: 'run-comments-sent' },
      el('summary', {
        textContent: `Sent earlier (${sent.length})`,
      }),
      list,
    );
    return folded;
  }

  function render(): void {
    const drafts = comments.drafts();
    const sent = comments.sent();
    const who = options.speaker();
    const wasOpen =
      element.querySelector<HTMLDetailsElement>('.run-comments-sent')?.open ??
      false;
    keepingFocus(element, () => {
      const parts: Node[] = [
        el('h3', {
          textContent:
            drafts.length === 0 ? 'Comments' : `Comments (${drafts.length})`,
        }),
      ];
      if (drafts.length === 0)
        parts.push(
          el('p', {
            className: 'hint',
            textContent: `Press a line number in the changes below, or select some code, to comment on it. Your comments go to ${who} together when you send the review.`,
          }),
        );
      else {
        const send = button(
          comments.sending ? 'Sending…' : `Send review to ${who}`,
          () => void options.send(),
          { className: 'run-comments-send', disabled: comments.sending },
        );
        send.dataset.focusKey = 'send';
        parts.push(
          el(
            'ol',
            { className: 'run-comments-list' },
            ...drafts.map((comment) => draftItem(options, element, comment)),
          ),
          el(
            'div',
            { className: 'run-comments-foot' },
            send,
            el('span', {
              className: 'hint',
              textContent: 'Anything typed in the reply box goes with them.',
            }),
          ),
        );
      }
      if (sent.length > 0) {
        const folded = sentList(sent);
        folded.open = wasOpen;
        parts.push(folded);
      }
      element.replaceChildren(...parts);
    });
  }

  return { element, render };
}

/** A draft in the bar: where it is, its text, Edit and Delete. */
function draftItem(
  options: ReviewBarOptions,
  bar: HTMLElement,
  comment: RunComment,
): HTMLElement {
  const { comments } = options;
  const where = commentPlaceLabel(comment);
  const shown = options.shows(comment);
  const go = button(where, () => options.reveal(comment.id), {
    className: 'run-comment-place',
    disabled: !shown,
  });
  go.dataset.focusKey = `go:${comment.id}`;
  const edit = button('Edit', () => options.reveal(comment.id, true), {
    className: 'small quiet',
    disabled: !shown,
  });
  edit.dataset.focusKey = `edit:${comment.id}`;
  edit.setAttribute('aria-label', `Edit the comment on ${where}`);
  const remove = button(
    'Delete',
    () => {
      // The row goes: the keyboard moves to the next one, or Send, or the
      // diff once no comment is left.
      const drafts = comments.drafts();
      const next =
        drafts[drafts.findIndex((each) => each.id === comment.id) + 1];
      void comments
        .remove(comment.id)
        .then(() =>
          (
            bar.querySelector<HTMLElement>(
              `[data-focus-key="go:${CSS.escape(next?.id ?? '')}"]`,
            ) ??
            bar.querySelector<HTMLElement>('.run-comments-send') ??
            bar.parentElement?.querySelector<HTMLElement>('.run-diff')
          )?.focus(),
        )
        .catch(options.onError);
    },
    { className: 'small quiet danger' },
  );
  remove.dataset.focusKey = `delete:${comment.id}`;
  remove.setAttribute('aria-label', `Delete the comment on ${where}`);
  return el(
    'li',
    { className: 'run-comment' },
    el(
      'div',
      { className: 'run-comment-head' },
      go,
      shown
        ? ''
        : el('span', {
            className: 'hint',
            textContent: 'Not in the changes shown',
          }),
      el('span', { className: 'run-comment-actions' }, edit, remove),
    ),
    el('p', { className: 'run-comment-text', textContent: comment.text }),
  );
}
