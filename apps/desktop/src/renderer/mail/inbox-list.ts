import type { MailConversationSummary, MailTriage } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { runTime } from '../runs/run-time.ts';
import { didAction } from '../tips/actions.ts';
import {
  createVirtualList,
  markPosition,
} from '../virtual-list/virtual-list.ts';
import { peopleLine, subjectLine } from './sender.ts';

export interface InboxList {
  readonly element: HTMLElement;
  render(
    list: readonly MailConversationSummary[],
    openId: number | undefined,
  ): void;
  /** Puts the keyboard on a message's row; false when it is not listed. */
  focus(id: number): boolean;
  /** Puts the keyboard on the open message's row, else the first; false with none. */
  focusCurrent(): boolean;
}

/** What triage's labels say on screen. */
const TRIAGE_WORDS: Record<MailTriage, string> = {
  needs_reply: 'Needs reply',
  fyi: 'FYI',
  newsletter: 'Newsletter',
};

/**
 * Who a row names: the people in it, or in Sent and Drafts whom its
 * newest message went to.
 */
export function whoLine(
  message: Pick<MailConversationSummary, 'people' | 'recipients'>,
  me: string,
  toLine: boolean,
): string {
  return toLine && message.recipients
    ? `To: ${message.recipients}`
    : peopleLine(message.people, me);
}

/** The words a screen reader hears for a row, in the order it shows them. */
function rowLabel(
  message: MailConversationSummary,
  me: string,
  toLine = false,
): string {
  return [
    message.seen ? '' : 'Unread',
    whoLine(message, me, toLine),
    message.count > 1 ? `${message.count} messages` : '',
    subjectLine(message.subject),
    message.summary ?? '',
    message.triage ? TRIAGE_WORDS[message.triage] : '',
    message.replied ? 'Replied' : '',
    runTime(message.date),
  ]
    .filter(Boolean)
    .join(', ');
}

/** The chips under a row's subject: triage's label and whether it was answered. */
function chips(message: MailConversationSummary): HTMLElement[] {
  const found: HTMLElement[] = [];
  if (message.triage) {
    const chip = el('span', {
      className: 'mail-chip',
      textContent: TRIAGE_WORDS[message.triage],
    });
    chip.dataset['triage'] = message.triage;
    found.push(chip);
  }
  if (message.replied)
    found.push(el('span', { className: 'mail-chip', textContent: 'Replied' }));
  return found;
}

/**
 * The inbox's conversations beside the open one, newest first: who is in
 * each and how many messages it holds. Unread ones are bold and say so to
 * screen readers. A redraw keeps the keyboard where it was and waits while
 * a button is pressed, so a sync can't take the click.
 */
export function createInboxList({
  area,
  open,
  me,
  toLine = () => false,
}: {
  area: HTMLElement;
  open(id: number): void;
  /** The account's address, which rows name as "me". */
  me(): string;
  /** Rows name whom mail went to, as in Sent and Drafts. */
  toLine?: () => boolean;
}): InboxList {
  const list = el('ul', { className: 'mail-list' });
  const element = el('nav', { className: 'mail-side' }, list);
  element.setAttribute('aria-label', 'Messages');
  let last: {
    list: readonly MailConversationSummary[];
    openId: number | undefined;
  } = {
    list: [],
    openId: undefined,
  };
  const guard = holdWhilePressed(area, () => draw());
  // A big inbox draws only the rows in view.
  const rows = createVirtualList<MailConversationSummary>({
    container: list,
    key: (message) => String(message.id),
    render: (message, index) => {
      return markPosition(item(message, last.openId), index, last.list.length);
    },
    spacer: () => el('li'),
    // A row of sender and subject, in mail.css.
    rowHeight: 52,
  });

  /** Draws a message's row if it is out of view and puts the keyboard on it. */
  function focusRow(id: number | undefined): boolean {
    if (id === undefined) return false;
    const row = rows.reveal(String(id))?.querySelector<HTMLElement>('button');
    row?.focus();
    return row !== undefined && row !== null;
  }

  function item(message: MailConversationSummary, openId: number | undefined) {
    const subject = subjectLine(message.subject);
    const from = el('span', {
      className: 'mail-item-from',
      textContent: whoLine(message, me(), toLine()),
    });
    const row = el(
      'button',
      { type: 'button', className: 'mail-item' },
      el(
        'span',
        { className: 'mail-item-top' },
        from,
        ...(message.count > 1
          ? [
              el('span', {
                className: 'mail-item-count',
                textContent: String(message.count),
              }),
            ]
          : []),
        el('span', {
          className: 'mail-item-time',
          textContent: runTime(message.date),
        }),
      ),
      el('span', { className: 'mail-item-subject', textContent: subject }),
      ...(message.summary
        ? [
            el('span', {
              className: 'mail-item-summary',
              textContent: message.summary,
            }),
          ]
        : []),
      ...(message.triage || message.replied
        ? [el('span', { className: 'mail-item-chips' }, ...chips(message))]
        : []),
    );
    row.dataset['mailId'] = String(message.id);
    row.dataset['seen'] = String(message.seen);
    row.setAttribute('aria-label', rowLabel(message, me(), toLine()));
    row.setAttribute('aria-current', String(message.id === openId));
    row.addEventListener('click', (event) => {
      // A click from the keyboard (Enter) is detail 0.
      if (event.detail > 0) didAction('mail-row-clicked');
      open(message.id);
    });
    return el('li', {}, row);
  }

  function draw(): void {
    if (guard.held()) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset[
      'mailId'
    ];
    rows.setItems(last.list);
    if (focused)
      list.querySelector<HTMLElement>(`[data-mail-id="${focused}"]`)?.focus();
  }

  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const id = (document.activeElement as HTMLElement | null)?.dataset[
      'mailId'
    ];
    const at = last.list.findIndex((message) => String(message.id) === id);
    if (at === -1) return;
    event.preventDefault();
    focusRow(last.list[event.key === 'ArrowDown' ? at + 1 : at - 1]?.id);
  });

  return {
    element,
    render(messages, openId) {
      last = { list: messages, openId };
      draw();
    },
    focus: focusRow,
    focusCurrent: () => focusRow(last.openId) || focusRow(last.list[0]?.id),
  };
}
