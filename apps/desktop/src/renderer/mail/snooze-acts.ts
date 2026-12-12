import type { MailConversation } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { didAction } from '../tips/actions.ts';
import { createLaterMenu, laterWords } from './later-menu.ts';
import { takeOut, type MessageActsOptions } from './message-moves.ts';
import { subjectLine } from './sender.ts';

/** What snoozing asks of the Mail view, for the reader's buttons. */
export interface SnoozeActions {
  /** Snoozes the conversation `id` is in until `at`. */
  snooze(id: number, at: Date): void;
  /** Puts the snoozed conversation `id` is in back in the inbox now. */
  unsnooze(id: number): void;
}

/**
 * Snooze and Unsnooze, as the view does them: the conversation leaves the
 * list at once and the host follows; the bar under the list says until
 * when and offers Undo. A refusal puts the list back as the host has it.
 */
export function createSnoozeActs(
  options: MessageActsOptions & {
    /** The Snoozed list shows: Unsnooze takes the row out of it. */
    inSnoozed(): boolean;
  },
): SnoozeActions {
  const { api, state, onError } = options;
  const reload = () => void options.loadList().catch(onError);

  function snooze(id: number, at: Date): void {
    const message = takeOut(options, id);
    if (!message) return;
    api.call('mail.snooze', { id, until: at.toISOString() }).then(
      ({ until }) => {
        state.leaving.delete(id);
        if (!state.visible) return;
        reload();
        options
          .layout()
          .undo.show(
            `Snoozed “${subjectLine(message.subject)}” until ${laterWords(new Date(until))}.`,
            () => putBack(id, message.snoozedUntil),
          );
      },
      (error: unknown) => {
        state.leaving.delete(id);
        onError(error);
        reload();
      },
    );
  }

  /** Undo of a snooze: the snooze it had before, or back in the inbox. */
  function putBack(id: number, before: string | undefined): void {
    if (before === undefined) return unsnooze(id, true);
    api.call('mail.snooze', { id, until: before }).then(reload, () =>
      // That time went by meanwhile: back in the inbox, as it would be now.
      unsnooze(id, true),
    );
  }

  /** Back in the inbox; `reopen` opens it there again (Undo of a snooze). */
  function unsnooze(id: number, reopen = false): void {
    const leaving = options.inSnoozed() ? takeOut(options, id) : undefined;
    api.call('mail.unsnooze', { id }).then(
      async () => {
        if (leaving) state.leaving.delete(id);
        if (!state.visible) return;
        await options.loadList();
        if (reopen && state.messages.some((m) => m.id === id)) {
          options.open(id);
          const layout = options.layout();
          if (layout.columns.contains(document.activeElement))
            layout.list.focus(id);
        }
        if (!reopen) options.layout().undo.show('Back in the inbox.');
      },
      (error: unknown) => {
        if (leaving) state.leaving.delete(id);
        options.layout().undo.show(errorText(error));
        reload();
      },
    );
  }

  return { snooze, unsnooze: (id) => unsnooze(id) };
}

/**
 * The reader's Snooze menu for an inbox conversation, and while it is
 * snoozed, when it comes back and Unsnooze. None outside the inbox.
 */
export function snoozeTools(
  conversation: MailConversation,
  actions: SnoozeActions,
): {
  /** Until when it is snoozed, for the head of the tools; none if it isn't. */
  until: HTMLElement[];
  elements: HTMLElement[];
  open(): void;
} {
  if (conversation.folder !== 'inbox')
    return { until: [], elements: [], open: () => {} };
  const { id, snoozedUntil } = conversation;
  const menu = createLaterMenu({
    text: snoozedUntil ? 'Snooze again' : 'Snooze',
    name: 'Snooze',
    title: 'Take the conversation out of the inbox until a time you pick (H)',
    choose: (at) => {
      didAction('mail-snooze-button-used');
      actions.snooze(id, at);
    },
    within: () => menu.button.closest('.mail-pane'),
  });
  if (!snoozedUntil)
    return { until: [], elements: [menu.element], open: () => menu.open() };
  return {
    until: [
      el('p', {
        className: 'mail-snoozed-until',
        textContent: `Snoozed until ${laterWords(new Date(snoozedUntil))}`,
      }),
    ],
    elements: [
      button('Unsnooze', () => actions.unsnooze(id), {
        className: 'quiet small',
        title: 'Put the conversation back in the inbox now',
      }),
      menu.element,
    ],
    open: () => menu.open(),
  };
}
