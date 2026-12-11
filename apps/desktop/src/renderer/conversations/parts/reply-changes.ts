import type { ReplyChange } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { itemLink, type OpenLink } from './rich-text.ts';

export interface ReplyChangesOptions {
  open: OpenLink;
  /** Takes back one change. */
  undo(change: ReplyChange): void;
  /** Changes whose undo is on its way. */
  undoing: ReadonlySet<number>;
}

/**
 * What a reply changed, one row each: what it did, a link to the page or
 * task, and Undo, or "Undone" once taken back. Each row's link and button
 * carry `data-change` so a redraw can put focus back where it was.
 */
export function replyChanges(
  changes: ReplyChange[],
  { open, undo, undoing }: ReplyChangesOptions,
): HTMLElement[] {
  if (changes.length === 0) return [];
  const rows = changes.map((change) => {
    const link = itemLink(change.ref.title, change.ref, open);
    link.dataset['change'] = String(change.id);
    const what = el(
      'span',
      { className: 'chat-change-what' },
      `${change.summary} `,
      link,
    );
    return el(
      'li',
      {
        className: change.undone ? 'chat-change undone' : 'chat-change',
      },
      what,
      change.undone
        ? el('span', { className: 'chat-change-state', textContent: 'Undone' })
        : undoButton(change, undo, undoing.has(change.id)),
    );
  });
  const list = el('ul', { className: 'chat-changes' }, ...rows);
  list.setAttribute('aria-label', 'Changes');
  return [
    el(
      'div',
      { className: 'chat-refs' },
      el('span', { className: 'chat-refs-label', textContent: 'Changed' }),
      list,
    ),
  ];
}

function undoButton(
  change: ReplyChange,
  undo: (change: ReplyChange) => void,
  busy: boolean,
): HTMLButtonElement {
  const button = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: busy ? 'Undoing…' : 'Undo',
  });
  // Not `disabled`, which would drop focus while the undo is on its way.
  if (busy) button.setAttribute('aria-disabled', 'true');
  // Starts with the visible word, so voice control finds it.
  button.setAttribute(
    'aria-label',
    `Undo, ${change.summary} ${change.ref.title || 'Untitled'}`,
  );
  button.dataset['change'] = String(change.id);
  button.addEventListener('click', () => undo(change));
  return button;
}

/**
 * Redraws inside `area`, then puts focus back on the change row's button
 * or link that had it: its link once Undo took the button away.
 */
export function keepingChangeFocus(
  area: HTMLElement,
  redraw: () => void,
): void {
  const active = document.activeElement;
  const focused =
    active instanceof HTMLElement && area.contains(active)
      ? active.dataset['change'] === undefined
        ? undefined
        : { id: active.dataset['change'], button: active.tagName === 'BUTTON' }
      : undefined;
  redraw();
  if (!focused) return;
  const matches = [
    ...area.querySelectorAll<HTMLElement>('[data-change]'),
  ].filter((node) => node.dataset['change'] === focused.id);
  const target =
    matches.find((node) => (node.tagName === 'BUTTON') === focused.button) ??
    matches[0];
  target?.focus();
}
