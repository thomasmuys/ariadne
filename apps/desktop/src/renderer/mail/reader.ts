import type {
  MailConversation,
  MailConversationMessage,
  MailMessage,
  MailReply,
  MailReplyKind,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import {
  createMessageCard,
  type CardActions,
  type MessageCard,
} from './message-card.ts';
import { createMoveButtons, type MoveActions } from './move-menu.ts';
import {
  createReplyBox,
  type ReplyActions,
  type ReplyBox,
} from './reply-box.ts';
import { sayInStatus } from './recipient-fields.ts';
import { subjectLine } from './sender.ts';
import { snoozeTools, type SnoozeActions } from './snooze-acts.ts';

/** Numbers each conversation's status line, so its id is its own. */
let statusLines = 0;

export interface ReaderActions
  extends
    ReplyActions,
    MoveActions,
    SnoozeActions,
    Omit<CardActions, 'answer'> {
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
  /** The newest loaded newsletter the palette can act on. */
  unsubscribeId(): number | undefined;
  unsubscribed(change: { key: string; unsubscribedAt: string }): void;
  /** Saves the reply being typed, before the view hides. */
  flush(): void;
  /**
   * Starts a reply of `kind` to message `id` of the open conversation, by
   * default the newest inbox one, with the keyboard in it. A message not
   * fetched yet opens first.
   */
  answer(kind: MailReplyKind, id?: number): void;
  /** Opens Move to… or Snooze for the open conversation. */
  openMenu(menu: 'move' | 'snooze'): void;
  /** Puts the keyboard on the newest message; false with none shown. */
  focus(): boolean;
}

/** What the reader says with nothing open, with the keys that open one. */
export const NOTHING_OPEN =
  'Choose a conversation to read it, or press J and K to move and Enter to open.';

/** Folded messages in a row that show as one "N older messages" line. */
const HIDE_FROM = 4;

/**
 * Which messages open at first: the newest, the one Reply answers, any
 * that were unread and any with a reply being written; the rest fold to
 * their header.
 */
export function openAtFirst(conversation: MailConversation): Set<number> {
  const open = new Set<number>([conversation.replyTo]);
  const newest = conversation.messages.at(-1);
  if (newest) open.add(newest.id);
  for (const message of conversation.messages)
    if (!message.seen || message.drafted) open.add(message.id);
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

function placeholder(text: string, role?: string): HTMLElement {
  const p = el('p', { className: 'mail-placeholder', textContent: text });
  if (role) p.setAttribute('role', role);
  return p;
}

/** One conversation as the reader shows it. */
interface Shown {
  id: number;
  count: number;
  /** The newest inbox message, which Reply answers by default. */
  replyTo: number;
  cards: Map<number, MessageCard>;
  /** Messages fetched so far, which a reply can start on. */
  loaded: Map<number, MailMessage>;
  /** Says new messages came in, once there are. */
  newer: HTMLElement;
  /** Where the reply form goes, under the messages. */
  slot: HTMLElement;
  /** Says what the reply did; stays when the form goes. */
  status: HTMLElement;
  box: ReplyBox | undefined;
  /** A reply asked for before its message was fetched. */
  pending: { id: number; kind: MailReplyKind; draft: boolean } | undefined;
  /** Where the keyboard goes back to when the form closes. */
  returnTo: HTMLElement | undefined;
  /** Opens Move to… or Snooze. */
  openMenu(menu: 'move' | 'snooze'): void;
}

/**
 * Keeps the form's reply with its message, so the form comes back as it
 * was left: the host saved the same.
 */
function keepReply(shown: Shown, box: ReplyBox, reply = box.reply()): void {
  const message = shown.loaded.get(box.messageId);
  if (message) shown.loaded.set(message.id, { ...message, reply });
}

/** Puts the form away once it sent or was discarded, and the keyboard back. */
function closeBox(shown: Shown, box: ReplyBox, sent?: MailReply): void {
  keepReply(shown, box, sent ?? { ...box.reply(), draft: null });
  if (shown.box !== box) return;
  const hadFocus = box.element.contains(document.activeElement);
  box.element.remove();
  shown.box = undefined;
  if (!hadFocus) return;
  const back = shown.returnTo?.isConnected ? shown.returnTo : undefined;
  if (back) back.focus();
  else shown.cards.get(box.messageId)?.focus();
}

/**
 * Starts a reply of `kind` to `message` in the conversation's one form,
 * saving the draft of another message's form first.
 */
function startAnswer(
  shown: Shown,
  message: MailMessage,
  {
    kind,
    focus,
    draft = false,
    actions,
  }: {
    kind: MailReplyKind;
    focus: boolean;
    draft?: boolean;
    actions: ReaderActions;
  },
): void {
  if (focus && document.activeElement instanceof HTMLElement)
    shown.returnTo = document.activeElement;
  if (shown.box?.messageId !== message.id) {
    if (shown.box) {
      shown.box.dispose();
      keepReply(shown, shown.box);
    }
    const box: ReplyBox = createReplyBox(
      shown.loaded.get(message.id) ?? message,
      {
        actions,
        say: (words) => sayInStatus(shown.status, words),
        statusId: shown.status.id,
        closed: (sent) => closeBox(shown, box, sent),
      },
    );
    shown.box = box;
    shown.slot.replaceChildren(box.element);
  }
  shown.box.start(kind, focus);
  if (draft) shown.box.writeDraft();
}

/**
 * Starts a reply of `kind` to message `id`, once it is fetched: one not
 * fetched yet opens, and the reply starts when it lands.
 */
function answerWhenLoaded(
  shown: Shown,
  asked: { id: number; kind: MailReplyKind; draft: boolean },
  actions: ReaderActions,
): void {
  const message = shown.loaded.get(asked.id);
  if (message) {
    startAnswer(shown, message, { ...asked, focus: true, actions });
    return;
  }
  shown.pending = asked;
  shown.cards.get(asked.id)?.setOpen(true);
}

/** Draft reply: a reply to the newest inbox message, written by the AI. */
function draftButton(shown: () => Shown, actions: ReaderActions) {
  return button(
    'Draft reply',
    () =>
      answerWhenLoaded(
        shown(),
        { id: shown().replyTo, kind: 'reply', draft: true },
        actions,
      ),
    {
      className: 'quiet small',
      title: 'Have AI write a reply to the newest message',
    },
  );
}

/** The conversation's subject, size and actions. */
function headOf(
  conversation: MailConversation,
  tools: HTMLElement,
  newer: HTMLElement,
): HTMLElement {
  const count = conversation.messages.length;
  return el(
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
}

/** The messages, oldest first, a long run of folded ones behind one line. */
function threadOf(
  conversation: MailConversation,
  cards: readonly MessageCard[],
): HTMLElement {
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
  return thread;
}

/**
 * Draws `conversation` in the reader's `element`: its header and actions,
 * its messages, and the reply form, which a saved draft brings back.
 */
function drawConversation(
  conversation: MailConversation,
  {
    element,
    actions,
    focusNewest,
  }: {
    element: HTMLElement;
    actions: ReaderActions;
    /** Put the keyboard on the newest message. */
    focusNewest: boolean;
  },
): Shown {
  const newer = el('p', { className: 'mail-note', hidden: true });
  newer.setAttribute('role', 'status');
  const status = el('p', {
    id: `mail-reply-status-${++statusLines}`,
    className: 'mail-reply-status',
  });
  status.setAttribute('role', 'status');
  const shown: Shown = {
    id: conversation.id,
    count: conversation.messages.length,
    replyTo: conversation.replyTo,
    cards: new Map(),
    loaded: new Map(),
    newer,
    slot: el('div', { className: 'mail-reply-slot' }),
    status,
    box: undefined,
    pending: undefined,
    returnTo: undefined,
    openMenu: () => undefined,
  };
  const onLoaded = (loaded: MailMessage) => {
    shown.loaded.set(loaded.id, loaded);
    const { pending } = shown;
    if (pending?.id === loaded.id) {
      shown.pending = undefined;
      startAnswer(shown, loaded, { ...pending, focus: true, actions });
    } else if (!shown.box && loaded.reply.draft !== null)
      startAnswer(shown, loaded, {
        kind: loaded.reply.kind,
        focus: false,
        actions,
      });
  };
  const cardActions = {
    ...actions,
    answer: (message: MailMessage, kind: MailReplyKind) =>
      startAnswer(shown, message, { kind, focus: true, actions }),
  };
  const me = actions.me();
  const cards = conversation.messages.map((message) => {
    const card = createMessageCard(message, {
      actions: cardActions,
      me,
      onLoaded,
    });
    shown.cards.set(message.id, card);
    return card;
  });
  const moves = createMoveButtons(
    conversation.id,
    conversation.folder,
    actions,
  );
  const snooze = snoozeTools(conversation, actions);
  shown.openMenu = (menu) => (menu === 'move' ? moves.open() : snooze.open());
  const tools = el(
    'div',
    { className: 'mail-tools' },
    ...snooze.until,
    draftButton(() => shown, actions),
    ...moves.buttons,
    ...snooze.elements,
  );
  const area = el(
    'section',
    { className: 'mail-reply-area' },
    shown.slot,
    status,
  );
  area.setAttribute('aria-label', 'Reply');
  element.replaceChildren(
    headOf(conversation, tools, newer),
    el(
      'div',
      { className: 'mail-scroll' },
      threadOf(conversation, cards),
      area,
    ),
  );
  const open = openAtFirst(conversation);
  for (const message of conversation.messages)
    if (open.has(message.id)) shown.cards.get(message.id)?.setOpen(true);
  if (focusNewest) cards.at(-1)?.focus();
  return shown;
}

/**
 * The open conversation: its subject and actions, its messages oldest
 * first (older read ones folded to a line), and one form that replies to,
 * replies to all or forwards one of its messages. A message's HTML shows
 * in a sandboxed frame served by the app, with remote images held back
 * until the user asks; nothing from a message is ever written into this
 * window as HTML.
 */
export function createReader(actions: ReaderActions): Reader {
  const element = el('section', { className: 'mail-pane' });
  element.setAttribute('aria-label', 'Conversation');
  // Holds the keyboard while a conversation opened by key loads.
  element.tabIndex = -1;
  let shown: Shown | undefined;
  /** Show them was pressed: the keyboard goes to the newest message. */
  let focusNewest = false;

  function clear(): void {
    // Keeps what was typed into the reply of the conversation going away.
    shown?.box?.dispose();
    for (const card of shown?.cards.values() ?? []) card.dispose();
    shown = undefined;
  }

  return {
    element,
    unsubscribeId() {
      if (!shown) return undefined;
      let id: number | undefined;
      for (const candidate of shown.cards.keys()) {
        const offer = shown.loaded.get(candidate)?.unsubscribe;
        if (offer && !offer.unsubscribedAt) id = candidate;
      }
      return id;
    },
    unsubscribed({ key, unsubscribedAt }) {
      if (!shown) return;
      for (const message of shown.loaded.values()) {
        if (message.unsubscribe?.key !== key) continue;
        message.unsubscribe.unsubscribedAt = unsubscribedAt;
        shown.cards.get(message.id)?.unsubscribed(unsubscribedAt);
      }
    },
    flush: () => shown?.box?.flush(),
    openMenu: (menu) => shown?.openMenu(menu),
    focus() {
      const newest = [...(shown?.cards.values() ?? [])].at(-1);
      newest?.focus();
      return newest !== undefined;
    },
    answer(kind, id) {
      if (!shown) return;
      answerWhenLoaded(
        shown,
        { id: id ?? shown.replyTo, kind, draft: false },
        actions,
      );
    },
    show(view) {
      clear();
      if (view.kind === 'conversation') {
        shown = drawConversation(view.conversation, {
          element,
          actions,
          focusNewest,
        });
        focusNewest = false;
        return;
      }
      element.replaceChildren(
        view.kind === 'none'
          ? placeholder(NOTHING_OPEN)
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
