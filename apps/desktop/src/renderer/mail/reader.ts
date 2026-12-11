import type {
  MailConversation,
  MailConversationMessage,
  MailMessage,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { didAction } from '../tips/actions.ts';
import {
  createMessageCard,
  type CardActions,
  type MessageCard,
} from './message-card.ts';
import type { MailAct } from './message-moves.ts';
import {
  createReplyBox,
  type ReplyActions,
  type ReplyBox,
} from './reply-box.ts';
import { subjectLine } from './sender.ts';

export interface ReaderActions extends ReplyActions, CardActions {
  /** Archives, deletes or marks unread the conversation. */
  act(act: MailAct, id: number): void;
  /** Opens the conversation again, with the messages that came in. */
  reopen(id: number): void;
  /** The account's address, which the reader names as "me". */
  me(): string;
}

export interface Reader {
  readonly element: HTMLElement;
  /** Nothing open, a conversation loading, one that failed, or one open. */
  show(
    view:
      | { kind: 'none' }
      | { kind: 'loading' }
      | { kind: 'error'; text: string }
      | { kind: 'conversation'; conversation: MailConversation },
  ): void;
  /**
   * The open conversation `id` now holds `count` messages: when that is
   * more than it shows, the reader offers to show them, without redrawing
   * under the user.
   */
  grew(id: number, count: number): void;
  /** Saves the reply being typed, before the view hides. */
  flush(): void;
}

/** Folded messages in a row that show as one "N older messages" line. */
const HIDE_FROM = 4;

/**
 * Which messages open at first: the newest, the one Reply answers, and
 * any that were unread; the rest fold to their header.
 */
export function openAtFirst(conversation: MailConversation): Set<number> {
  const open = new Set<number>([conversation.replyTo]);
  const newest = conversation.messages.at(-1);
  if (newest) open.add(newest.id);
  for (const message of conversation.messages)
    if (!message.seen) open.add(message.id);
  return open;
}

/**
 * The folded messages between the first and the first open one that hide
 * behind one line, when there are at least `HIDE_FROM` of them.
 */
export function hiddenAtFirst(
  messages: readonly MailConversationMessage[],
  open: ReadonlySet<number>,
): Set<number> {
  const firstOpen = messages.findIndex((message) => open.has(message.id));
  const between = messages.slice(1, firstOpen === -1 ? 0 : firstOpen);
  return between.length >= HIDE_FROM
    ? new Set(between.map((message) => message.id))
    : new Set();
}

/** Archive, Delete and Mark unread, each with its key in the tooltip. */
function moveButtons(id: number, actions: ReaderActions): HTMLButtonElement[] {
  const make = (text: string, act: MailAct, title: string) =>
    button(
      text,
      () => {
        didAction('mail-button-used');
        actions.act(act, id);
      },
      { className: 'quiet small', title },
    );
  return [
    make(
      'Archive',
      'archive',
      'Move the conversation to the account’s archive (E)',
    ),
    make(
      'Delete',
      'trash',
      'Move the conversation to the account’s Trash (Delete)',
    ),
    make(
      'Mark unread',
      'unread',
      'Mark the conversation unread here and on the server (U)',
    ),
  ];
}

function placeholder(text: string, role?: string): HTMLElement {
  const p = el('p', { className: 'mail-placeholder', textContent: text });
  if (role) p.setAttribute('role', role);
  return p;
}

/** One conversation as the reader shows it. */
interface Shown {
  id: number;
  count: number;
  cards: MessageCard[];
  /** Says new messages came in, once there are. */
  newer: HTMLElement;
}

/**
 * Draws `conversation` in the reader's `element`: its header and actions,
 * its messages, and the reply once the message it answers is fetched.
 */
function drawConversation(
  conversation: MailConversation,
  {
    element,
    actions,
    focusNewest,
    replied,
    hasReply,
  }: {
    element: HTMLElement;
    actions: ReaderActions;
    /** Put the keyboard on the newest message. */
    focusNewest: boolean;
    replied(box: ReplyBox): void;
    hasReply(): boolean;
  },
): Shown {
  const tools = el(
    'div',
    { className: 'mail-tools' },
    ...moveButtons(conversation.id, actions),
  );
  const count = conversation.messages.length;
  const newer = el('p', { className: 'mail-note', hidden: true });
  newer.setAttribute('role', 'status');
  const head = el(
    'header',
    { className: 'mail-pane-head' },
    el('h2', {
      className: 'mail-subject',
      textContent: subjectLine(conversation.subject),
    }),
    ...(count > 1
      ? [
          el('p', {
            className: 'mail-meta',
            textContent: `${count} messages`,
          }),
        ]
      : []),
    tools,
    newer,
  );
  const replyArea = el('div', { className: 'mail-reply-slot' });
  const onLoaded = (loaded: MailMessage) => {
    if (hasReply() || loaded.id !== conversation.replyTo) return;
    const reply = createReplyBox(loaded, actions);
    replied(reply);
    tools.prepend(...reply.starters);
    replyArea.replaceChildren(reply.element);
  };
  const me = actions.me();
  const cards = conversation.messages.map((message) =>
    createMessageCard(message, { actions, me, onLoaded }),
  );
  const open = openAtFirst(conversation);
  const hidden = hiddenAtFirst(conversation.messages, open);
  const thread = el('ol', { className: 'mail-thread' });
  thread.setAttribute('aria-label', 'Messages');
  conversation.messages.forEach((message, at) => {
    const card = cards[at];
    if (!card) return;
    card.element.hidden = hidden.has(message.id);
    thread.append(card.element);
  });
  if (hidden.size > 0) {
    const more = button(
      `${hidden.size} older messages`,
      () => {
        for (const card of cards) card.element.hidden = false;
        more.parentElement?.remove();
        cards[1]?.focus();
      },
      { className: 'quiet small mail-more' },
    );
    cards[0]?.element.after(el('li', { className: 'mail-card-more' }, more));
  }
  element.replaceChildren(
    head,
    el('div', { className: 'mail-scroll' }, thread, replyArea),
  );
  conversation.messages.forEach((message, at) => {
    if (open.has(message.id)) cards[at]?.setOpen(true);
  });
  if (focusNewest) cards.at(-1)?.focus();
  return { id: conversation.id, count, cards, newer };
}

/**
 * The open conversation: its subject and actions, its messages oldest
 * first (older read ones folded to a line), and the reply to its newest
 * inbox message. A message's HTML shows in a sandboxed frame served by the
 * app, with remote images held back until the user asks; nothing from a
 * message is ever written into this window as HTML.
 */
export function createReader(actions: ReaderActions): Reader {
  const element = el('section', { className: 'mail-pane' });
  element.setAttribute('aria-label', 'Conversation');
  let shown: Shown | undefined;
  let reply: ReplyBox | undefined;
  /** Show them was pressed: the keyboard goes to the newest message. */
  let focusNewest = false;

  function clear(): void {
    // Keeps what was typed into the reply of the conversation going away.
    reply?.dispose();
    reply = undefined;
    for (const card of shown?.cards ?? []) card.dispose();
    shown = undefined;
  }

  function draw(conversation: MailConversation): void {
    shown = drawConversation(conversation, {
      element,
      actions,
      focusNewest,
      replied: (box) => (reply = box),
      hasReply: () => reply !== undefined,
    });
    focusNewest = false;
  }

  return {
    element,
    flush: () => reply?.flush(),
    show(view) {
      clear();
      if (view.kind === 'conversation') {
        draw(view.conversation);
        return;
      }
      element.replaceChildren(
        view.kind === 'none'
          ? placeholder('Choose a conversation to read it.')
          : view.kind === 'loading'
            ? placeholder('Loading…', 'status')
            : placeholder(view.text, 'alert'),
      );
    },
    grew(id, count) {
      if (shown?.id !== id || count <= shown.count) return;
      const { newer } = shown;
      if (!newer.hidden) return;
      newer.replaceChildren(
        'New messages came in. ',
        button(
          'Show them',
          () => {
            focusNewest = true;
            actions.reopen(id);
          },
          {
            className: 'quiet small',
          },
        ),
      );
      newer.hidden = false;
    },
  };
}
