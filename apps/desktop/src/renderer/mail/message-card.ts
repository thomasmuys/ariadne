import {
  mailUrl,
  type MailConversationMessage,
  type MailMessage,
  type MailReplyKind,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { runTime } from '../runs/run-time.ts';
import { isMac } from '../shell.ts';
import { didAction } from '../tips/actions.ts';
import { createAttachmentList, type AttachmentActions } from './attachments.ts';
import { senderLine, senderName, subjectLine } from './sender.ts';

/** What a message's card asks of the view. */
export interface CardActions extends AttachmentActions {
  /** Fetches the message's body (`mail.get`). */
  load(id: number): Promise<MailMessage>;
  makeTask(message: MailMessage): Promise<{ taskId: string; key: string }>;
  /** Starts a reply, a reply to all or a forward of the message. */
  answer(message: MailMessage, kind: MailReplyKind): void;
  openTask(taskId: string): void;
  onError(error: unknown): void;
  /** Unsubscribes from the list message `id` came from; true once done. */
  unsubscribe(id: number): Promise<boolean>;
}

export interface MessageCard {
  readonly element: HTMLLIElement;
  /** Opens or folds the message; opening fetches its body the first time. */
  setOpen(open: boolean): void;
  /** Puts the keyboard on the card's header. */
  focus(): void;
  unsubscribed(date: string): void;
  /** The card is going: late answers change nothing. */
  dispose(): void;
}

function fullDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

/** Characters a line of mail text holds in the reader, about. */
const LINE_CHARS = 90;
const LINE_PX = 21;
/** The frame's padding, above and below. */
const FRAME_PAD_PX = 32;

/**
 * How tall a message's frame starts, from its text: the frame runs no
 * scripts and is another origin, so its page can't be measured. Short
 * replies get a short frame; long and formatted mail is capped and
 * scrolls inside, and the user can drag the frame taller.
 */
export function frameHeight(
  message: Pick<MailMessage, 'text' | 'html'>,
): number {
  let lines = 0;
  for (const line of message.text.slice(0, 50_000).split('\n'))
    lines += Math.max(1, Math.ceil(line.length / LINE_CHARS));
  const estimate = lines * LINE_PX + FRAME_PAD_PX;
  // Formatted mail runs taller than its text: tables, pictures, spacing.
  return message.html === null
    ? Math.min(Math.max(estimate, 96), 640)
    : Math.min(Math.max(Math.round(estimate * 1.4), 240), 720);
}

function frameFor(message: MailMessage, images: boolean): HTMLIFrameElement {
  const frame = el('iframe', {
    className: 'mail-frame',
    src: mailUrl(message.id, images),
    title: `Message from ${senderName(message)}: ${subjectLine(message.subject)}`,
  });
  // No scripts, forms, popups or same origin: the frame can only show.
  frame.setAttribute('sandbox', '');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.style.height = `${frameHeight(message)}px`;
  return frame;
}

function taskButton(
  message: MailMessage,
  actions: CardActions,
  made: HTMLElement,
): HTMLButtonElement {
  const task = button(
    'Make task',
    () => {
      if (task.getAttribute('aria-disabled') === 'true') return;
      task.setAttribute('aria-disabled', 'true');
      actions
        .makeTask(message)
        .then(({ taskId, key }) => {
          made.replaceChildren(
            `Made ${key}. `,
            button(`Open ${key}`, () => actions.openTask(taskId), {
              className: 'quiet small',
            }),
          );
          made.hidden = false;
        })
        .catch(actions.onError)
        .finally(() => task.removeAttribute('aria-disabled'));
    },
    { className: 'quiet small', title: 'Make a task from this message' },
  );
  return task;
}

/** Reply, Reply all and Forward, each with its key in the tooltip. */
function answerButtons(
  message: MailMessage,
  actions: CardActions,
): HTMLButtonElement[] {
  const make = (text: string, kind: MailReplyKind, title: string) =>
    button(
      text,
      () => {
        didAction('mail-reply-button-used');
        actions.answer(message, kind);
      },
      {
        className: 'quiet small',
        title,
      },
    );
  return [
    make('Reply', 'reply', 'Reply to the sender (R)'),
    make(
      'Reply all',
      'replyAll',
      'Reply to the sender and everyone in To and Cc (A)',
    ),
    make('Forward', 'forward', 'Forward the message with its files (F)'),
  ];
}

function unsubscribedNote(date: string): HTMLElement {
  const textContent =
    'Unsubscribed on ' +
    new Date(date).toLocaleDateString(undefined, { dateStyle: 'medium' });
  return el('span', { className: 'mail-meta', textContent });
}

/** How Unsubscribe will do it, for its tooltip. */
const UNSUBSCRIBE_WAYS = {
  'one-click': 'with one click on the sender’s site',
  mail: 'by sending the list an unsubscribe mail',
  web: 'on the sender’s web page, after you say so',
} as const;

/**
 * Unsubscribe, for a message whose header names a way: busy while it
 * runs, and Unsubscribed once done.
 */
function unsubscribeButton(
  message: MailMessage,
  actions: CardActions,
): HTMLElement[] {
  const way = message.unsubscribe;
  if (!way) return [];
  if (way.unsubscribedAt) return [unsubscribedNote(way.unsubscribedAt)];
  const keys = isMac() ? '⌘U' : 'Ctrl+U';
  const unsubscribe = button(
    'Unsubscribe',
    () => {
      if (unsubscribe.getAttribute('aria-disabled') === 'true') return;
      unsubscribe.setAttribute('aria-disabled', 'true');
      unsubscribe.textContent = 'Unsubscribing…';
      void actions.unsubscribe(message.id).then((done) => {
        unsubscribe.textContent = done ? 'Unsubscribed' : 'Unsubscribe';
        if (!done) unsubscribe.removeAttribute('aria-disabled');
      });
    },
    {
      className: 'quiet small',
      title: `Stop this mail ${UNSUBSCRIBE_WAYS[way.via]} (${keys})`,
    },
  );
  unsubscribe.classList.add('mail-unsubscribe');
  unsubscribe.setAttribute(
    'aria-keyshortcuts',
    isMac() ? 'Meta+U' : 'Control+U',
  );
  return [unsubscribe];
}

/** When the user answered the message from Ariadne, as notes under it. */
function sentNotes({ reply }: MailMessage): string[] {
  return [
    ...(reply.repliedAt
      ? [`You replied from Ariadne on ${fullDate(reply.repliedAt)}.`]
      : []),
    ...(reply.forwardedAt
      ? [`You forwarded this from Ariadne on ${fullDate(reply.forwardedAt)}.`]
      : []),
  ];
}

/** What the card shows of an opened message, and how to show it again. */
interface Shown {
  message: MailMessage;
  /** The user asked for pictures from the web. */
  images: boolean;
  /** The user asked for the text instead of the formatted message. */
  asText: boolean;
  element: HTMLElement;
  body: HTMLElement;
}

function drawBody(shown: Shown): void {
  const { message } = shown;
  // A new frame each time: one whose `src` changes may not load again
  // after an error page (lessons, PR for #351).
  shown.body.replaceChildren(
    message.html === null || shown.asText
      ? el('pre', {
          className: 'mail-text',
          textContent: message.text || '(This message has no text.)',
        })
      : frameFor(message, shown.images),
  );
}

/** Switches between the formatted message and its text, and loads pictures. */
function formatButtons(shown: Shown): HTMLButtonElement[] {
  const label = () => (shown.asText ? 'Show formatted' : 'Show as text');
  const toggle = button(
    label(),
    () => {
      shown.asText = !shown.asText;
      toggle.textContent = label();
      drawBody(shown);
    },
    { className: 'quiet small' },
  );
  if (!shown.message.remoteImages || shown.images) return [toggle];
  const load = button(
    'Show images',
    () => {
      shown.images = true;
      shown.asText = false;
      toggle.textContent = label();
      shown.element.querySelector('.mail-images-note')?.remove();
      // Keep the keyboard in the row once the button goes.
      toggle.focus();
      load.remove();
      drawBody(shown);
    },
    {
      className: 'quiet small',
      title:
        'Load this message’s pictures from the web. The sender can see that you opened it.',
    },
  );
  return [toggle, load];
}

function notes(shown: Shown): HTMLElement[] {
  const { message } = shown;
  const found: HTMLElement[] = [];
  const note = (className: string, textContent: string) =>
    found.push(el('p', { className, textContent }));
  if (message.html !== null && message.remoteImages && !shown.images)
    note(
      'mail-note mail-images-note',
      'Pictures from the web are hidden, so the sender can’t tell you opened this.',
    );
  if (message.truncated)
    note('mail-note', 'This message is too large to show in full.');
  return found;
}

/** An opened message: who it went to, its tools, notes, files and body. */
function openedParts(
  message: MailMessage,
  actions: CardActions,
): HTMLElement[] {
  const body = el('div', { className: 'mail-body' });
  const details = el('div', { className: 'mail-card-details' });
  const shown: Shown = {
    message,
    images: false,
    asText: false,
    element: details,
    body,
  };
  const made = el('p', { className: 'mail-made', hidden: true });
  made.setAttribute('role', 'status');
  const meta = (textContent: string) =>
    el('p', { className: 'mail-meta', textContent });
  const attachments = createAttachmentList(message, actions);
  details.append(
    meta(`From ${senderLine(message.from)}`),
    ...(message.to ? [meta(`To ${message.to}`)] : []),
    ...(message.cc ? [meta(`Cc ${message.cc}`)] : []),
    meta(fullDate(message.date)),
    ...sentNotes(message).map(meta),
    el(
      'div',
      { className: 'mail-tools' },
      ...answerButtons(message, actions),
      taskButton(message, actions, made),
      ...(message.html === null ? [] : formatButtons(shown)),
      ...unsubscribeButton(message, actions),
    ),
    made,
    ...notes(shown),
    ...(attachments ? [attachments] : []),
  );
  drawBody(shown);
  return [details, body];
}

/** The folded line under the sender: triage's summary, else who it went to. */
function preview(message: MailConversationMessage): string {
  if (message.summary) return message.summary;
  // Names only, as a folded line has room for: "To Thomas, Sam".
  const names = withoutAddresses(message.recipients);
  return names ? `To ${names}` : '';
}

/** "Sam <sam@x.org>, Ann <ann@x.org>" as "Sam, Ann"; bare addresses stay. */
function withoutAddresses(recipients: string): string {
  return recipients
    .split(', ')
    .map((one) => {
      const open = one.lastIndexOf(' <');
      return open > 0 && one.endsWith('>') ? one.slice(0, open) : one;
    })
    .join(', ');
}

/**
 * One message of an open conversation: a header that folds and opens it
 * (sender, time, and a one-line preview while folded), and once open its
 * details and body, fetched the first time. `onLoaded` hears the fetched
 * message, so the reader can offer a reply to it.
 */
export function createMessageCard(
  message: MailConversationMessage,
  {
    actions,
    me,
    onLoaded,
  }: {
    actions: CardActions;
    /** The account's address, which the card names as "me". */
    me: string;
    onLoaded?(loaded: MailMessage): void;
  },
): MessageCard {
  const mine =
    me !== '' && message.from.address.toLowerCase() === me.toLowerCase();
  const line = el('span', {
    className: 'mail-card-preview',
    textContent: preview(message),
  });
  const head = button('', () => setOpen(!isOpen), {
    className: 'mail-card-head',
  });
  head.append(
    el(
      'span',
      { className: 'mail-card-top' },
      el('span', {
        className: 'mail-card-from',
        textContent: mine ? 'me' : senderName(message),
      }),
      el('span', {
        className: 'mail-item-time',
        textContent: runTime(message.date),
        title: fullDate(message.date),
      }),
    ),
    line,
  );
  const content = el('div', {
    className: 'mail-card-content',
    id: `mail-card-${message.id}`,
    hidden: true,
  });
  head.setAttribute('aria-controls', content.id);
  const element = el('li', { className: 'mail-card' }, head, content);
  element.dataset['messageId'] = String(message.id);
  element.dataset['seen'] = String(message.seen);
  let isOpen = false;
  let loading: Promise<void> | undefined;
  let gone = false;

  function load(): void {
    // Try again goes as the fetch starts: the keyboard goes to the header.
    if (content.contains(document.activeElement)) head.focus();
    const status = el('p', {
      className: 'mail-placeholder',
      textContent: 'Loading…',
    });
    status.setAttribute('role', 'status');
    content.replaceChildren(status);
    loading = actions.load(message.id).then(
      (loaded) => {
        if (gone) return;
        content.replaceChildren(...openedParts(loaded, actions));
        onLoaded?.(loaded);
      },
      (error: unknown) => {
        if (gone) return;
        loading = undefined;
        const alert = el('p', {
          className: 'mail-placeholder',
          textContent: errorText(error),
        });
        alert.setAttribute('role', 'alert');
        const retry = button('Try again', () => load(), {
          className: 'quiet small',
        });
        content.replaceChildren(alert, retry);
      },
    );
  }

  function setOpen(open: boolean): void {
    isOpen = open;
    head.setAttribute('aria-expanded', String(open));
    element.dataset['open'] = String(open);
    content.hidden = !open;
    line.hidden = open;
    if (open && !loading) load();
  }

  setOpen(false);
  return {
    element,
    setOpen,
    unsubscribed(date) {
      const action = content.querySelector('.mail-unsubscribe');
      if (action === document.activeElement) head.focus();
      action?.replaceWith(unsubscribedNote(date));
    },
    focus: () => head.focus(),
    dispose() {
      gone = true;
    },
  };
}
