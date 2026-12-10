import type { MailSummary } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { runTime } from '../runs/run-time.ts';

export interface InboxList {
  readonly element: HTMLElement;
  render(list: readonly MailSummary[], openId: number | undefined): void;
}

/** The sender as the list shows it: the name, else the address. */
export function senderName(message: MailSummary): string {
  return message.from.name || message.from.address || 'Unknown sender';
}

/**
 * The inbox beside the open message, newest first. Unread messages are
 * bold and say so to screen readers. A redraw keeps the keyboard where it
 * was and waits while a button is pressed, so a sync can't take the click.
 */
export function createInboxList({
  area,
  open,
}: {
  area: HTMLElement;
  open(id: number): void;
}): InboxList {
  const list = el('ul', { className: 'mail-list' });
  const element = el('nav', { className: 'mail-side' }, list);
  element.setAttribute('aria-label', 'Inbox');
  let last: { list: readonly MailSummary[]; openId: number | undefined } = {
    list: [],
    openId: undefined,
  };
  const guard = holdWhilePressed(area, () => draw());

  function item(message: MailSummary, openId: number | undefined) {
    const subject = message.subject || '(no subject)';
    const row = el(
      'button',
      { type: 'button', className: 'mail-item' },
      el(
        'span',
        { className: 'mail-item-top' },
        el('span', {
          className: 'mail-item-from',
          textContent: senderName(message),
        }),
        el('span', {
          className: 'mail-item-time',
          textContent: runTime(message.date),
        }),
      ),
      el('span', { className: 'mail-item-subject', textContent: subject }),
    );
    row.dataset['mailId'] = String(message.id);
    row.dataset['seen'] = String(message.seen);
    if (!message.seen)
      row.setAttribute(
        'aria-label',
        `Unread, ${senderName(message)}, ${subject}, ${runTime(message.date)}`,
      );
    row.setAttribute('aria-current', String(message.id === openId));
    row.addEventListener('click', () => open(message.id));
    return el('li', {}, row);
  }

  function draw(): void {
    if (guard.held()) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset[
      'mailId'
    ];
    list.replaceChildren(...last.list.map((m) => item(m, last.openId)));
    if (focused)
      list.querySelector<HTMLElement>(`[data-mail-id="${focused}"]`)?.focus();
  }

  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...list.querySelectorAll<HTMLElement>('.mail-item')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at === -1) return;
    event.preventDefault();
    rows[event.key === 'ArrowDown' ? at + 1 : at - 1]?.focus();
  });

  return {
    element,
    render(messages, openId) {
      last = { list: messages, openId };
      draw();
    },
  };
}
