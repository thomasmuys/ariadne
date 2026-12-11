import type { MailScheduled } from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { laterText } from './later-menu.ts';
import { subjectLine } from './sender.ts';

/** What the Scheduled list's buttons do. */
export interface ScheduledActions {
  /** Sends it now; the user pressed Send now twice. */
  sendScheduled(mail: MailScheduled): void;
  /** Takes it off the schedule and opens it as a draft to change. */
  editScheduled(mail: MailScheduled): void;
  /** Takes it off the schedule; it stays a draft. */
  cancelScheduled(mail: MailScheduled): void;
}

export interface ScheduledList {
  readonly element: HTMLElement;
  /** Draws the scheduled mail, the first to go first. */
  render(mails: readonly MailScheduled[]): void;
}

/** Who a scheduled mail goes to, in a few words. */
function toLine(mail: Pick<MailScheduled, 'to' | 'cc' | 'bcc'>): string {
  const all = [...mail.to, ...mail.cc, ...mail.bcc];
  if (all.length === 0) return 'No one';
  const more = all.length > 2 ? ` and ${all.length - 2} more` : '';
  return `To ${all.slice(0, 2).join(', ')}${more}`;
}

/** Where a scheduled mail stands, in words: waiting, going, or why it failed. */
export function scheduledState(mail: MailScheduled, now = new Date()): string {
  if (mail.state === 'sending') return 'Sending…';
  if (mail.state === 'failed')
    return `Not sent: ${mail.error ?? 'it could not go out.'}${mail.retrying ? ' Ariadne tries again soon.' : ''}`;
  return Date.parse(mail.sendAt) <= now.getTime()
    ? 'Goes out at the next check'
    : `Goes out ${laterText(new Date(mail.sendAt), now)}`;
}

/** The words a screen reader hears for a scheduled mail's row. */
function rowLabel(mail: MailScheduled): string {
  return [subjectLine(mail.subject), toLine(mail), scheduledState(mail)].join(
    ', ',
  );
}

/**
 * The mail scheduled to go out later, in Scheduled: whom each goes to,
 * its subject, when it goes (or why it failed), and Send now, Edit and
 * Cancel. Edit and Cancel make it a draft again, so nothing written is
 * lost. A redraw keeps the keyboard on the row it was in and waits while
 * a button is pressed.
 */
export function createScheduledList({
  area,
  actions,
  away,
}: {
  area: HTMLElement;
  actions: ScheduledActions;
  /** Puts the keyboard elsewhere once the focused row and every other went. */
  away(): void;
}): ScheduledList {
  const list = el('ul', { className: 'mail-list mail-scheduled-list' });
  const element = el(
    'section',
    { className: 'mail-scheduled', hidden: true },
    list,
  );
  element.setAttribute('aria-label', 'Scheduled mail');
  let last: readonly MailScheduled[] = [];
  /** The rows drawn, by id, with what each was drawn from. */
  let drawn = new Map<string, { from: string; item: HTMLElement }>();
  const guard = holdWhilePressed(area, () => draw());

  function row(mail: MailScheduled): HTMLElement {
    const send = button('Send now', () => undefined, {
      className: 'quiet small',
    });
    armOnce(send, {
      armedText: 'Send now?',
      armedLabel: 'Send now, press again to send this mail now',
      onConfirm: () => actions.sendScheduled(mail),
    });
    const sending = mail.state === 'sending';
    const item = el(
      'li',
      { className: 'mail-scheduled-item' },
      el(
        'div',
        { className: 'mail-item-top' },
        el('span', { className: 'mail-item-from', textContent: toLine(mail) }),
      ),
      el('span', {
        className: 'mail-item-subject',
        textContent: subjectLine(mail.subject),
      }),
      el('span', {
        className: 'mail-scheduled-state',
        textContent: scheduledState(mail),
      }),
      el(
        'div',
        { className: 'mail-scheduled-actions', hidden: sending },
        send,
        button('Edit', () => actions.editScheduled(mail), {
          className: 'quiet small',
          title: 'Take it off the schedule and change it',
        }),
        button('Cancel', () => actions.cancelScheduled(mail), {
          className: 'quiet small',
          title: 'Take it off the schedule; it stays a draft',
        }),
      ),
    );
    item.dataset['scheduledId'] = mail.id;
    item.dataset['state'] = mail.state;
    item.setAttribute('aria-label', rowLabel(mail));
    return item;
  }

  /**
   * The rows for `last`, keeping each unchanged row as it is, so a redraw
   * leaves an armed Send now armed; undefined when nothing changed.
   */
  function rowsNow(): HTMLElement[] | undefined {
    const next = new Map<string, { from: string; item: HTMLElement }>();
    const items = last.map((mail) => {
      const from = JSON.stringify(mail) + scheduledState(mail);
      const kept = drawn.get(mail.id);
      const item = kept?.from === from ? kept.item : row(mail);
      next.set(mail.id, { from, item });
      return item;
    });
    const same =
      items.length === list.children.length &&
      items.every((item, i) => list.children[i] === item);
    drawn = next;
    return same ? undefined : items;
  }

  function draw(): void {
    if (guard.held()) return;
    const items = rowsNow();
    element.hidden = last.length === 0;
    if (!items) return;
    const active = document.activeElement;
    const focused =
      active instanceof HTMLElement && list.contains(active)
        ? {
            id: active.closest<HTMLElement>('[data-scheduled-id]')?.dataset[
              'scheduledId'
            ],
            text: active.textContent,
          }
        : undefined;
    list.replaceChildren(...items);
    if (!focused) return;
    const again = list.querySelector<HTMLElement>(
      `[data-scheduled-id="${CSS.escape(focused.id ?? '')}"]`,
    );
    // The same button again, else the row's first, else the next row's.
    const buttons = [
      ...(again ?? list).querySelectorAll<HTMLButtonElement>('button'),
    ].filter((each) => !each.closest('[hidden]'));
    const near =
      buttons.find((each) => each.textContent === focused.text) ?? buttons[0];
    if (near) near.focus();
    else away();
  }

  return {
    element,
    render(mails) {
      last = mails;
      draw();
    },
  };
}
