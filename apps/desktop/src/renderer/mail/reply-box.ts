import type { MailMessage, MailReply } from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { senderLine } from './sender.ts';

/** What the reply box asks the host to do for the open message. */
export interface ReplyActions {
  writeDraft(id: number): Promise<MailReply>;
  saveDraft(id: number, draft: string | null): Promise<MailReply>;
  send(id: number, text: string): Promise<MailReply>;
}

export interface ReplyBox {
  readonly element: HTMLElement;
  /** The buttons that start a reply, for the message's toolbar. */
  readonly starters: HTMLButtonElement[];
  /** Saves what is typed now rather than after the pause. */
  flush(): void;
  /** Saves what is typed; the box is about to go. */
  dispose(): void;
}

/** How long typing pauses before a draft is saved. */
const SAVE_AFTER_MS = 800;

/** When a reply went out, for the note under the message. */
function sentNote(reply: MailReply): string {
  if (!reply.sentAt) return '';
  const at = new Date(reply.sentAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return `You replied from Ariadne on ${at}.`;
}

/** Marks a button busy without dropping its focus (lessons, PR for #451). */
function busy(control: HTMLButtonElement, on: boolean): void {
  if (on) control.setAttribute('aria-disabled', 'true');
  else control.removeAttribute('aria-disabled');
}

const isBusy = (control: HTMLButtonElement) =>
  control.getAttribute('aria-disabled') === 'true';

/** The parts of one message's reply, shared by its buttons. */
interface Parts {
  id: number;
  actions: ReplyActions;
  text: HTMLTextAreaElement;
  box: HTMLElement;
  sent: HTMLElement;
  /** The Reply button, where focus goes when the box closes. */
  start: HTMLButtonElement;
  /** The text the host holds as the draft. */
  saved: string;
  /** The message is no longer shown: late answers change nothing. */
  gone: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  say(words: string): void;
}

/** Saves the typed text when it differs from what the host holds. */
function save(parts: Parts): void {
  clearTimeout(parts.timer);
  parts.timer = undefined;
  const value = parts.text.value;
  if (value === parts.saved) return;
  parts.saved = value;
  parts.actions.saveDraft(parts.id, value.trim() ? value : null).then(
    () => parts.say('Draft saved.'),
    (error: unknown) => parts.say(errorText(error)),
  );
}

function open(parts: Parts, value?: string): void {
  if (value !== undefined) parts.text.value = value;
  parts.box.hidden = false;
  parts.text.focus();
}

/** How long Draft reply waits for the press that replaces typed text. */
const CONFIRM_MS = 3000;

/**
 * Has the AI write the draft; the field is read-only until it lands. Over
 * text the user wrote it asks for a second press, since the draft replaces it.
 */
function writeButton(parts: Parts): HTMLButtonElement {
  const { text } = parts;
  let confirmUntil = 0;
  const write = button(
    'Draft reply',
    () => {
      if (isBusy(write)) return;
      if (text.value.trim() && Date.now() > confirmUntil) {
        confirmUntil = Date.now() + CONFIRM_MS;
        write.textContent = 'Replace draft?';
        parts.say('Press again to replace your reply with a new draft.');
        setTimeout(() => (write.textContent = 'Draft reply'), CONFIRM_MS);
        return;
      }
      confirmUntil = 0;
      write.textContent = 'Draft reply';
      save(parts);
      busy(write, true);
      text.readOnly = true;
      text.setAttribute('aria-busy', 'true');
      parts.box.hidden = false;
      parts.say('Writing a draft…');
      parts.actions
        .writeDraft(parts.id)
        .then((next) => {
          if (parts.gone) return;
          parts.saved = next.draft ?? '';
          text.readOnly = false;
          open(parts, parts.saved);
          parts.say(
            'Draft written. Read it and change what you like before sending.',
          );
        })
        .catch((error: unknown) => parts.say(errorText(error)))
        .finally(() => {
          busy(write, false);
          text.readOnly = false;
          text.removeAttribute('aria-busy');
        });
    },
    {
      className: 'quiet small',
      title: 'Have AI write a reply from the message and your workspace',
    },
  );
  return write;
}

/** Sends on a second press, with the text as it is then. */
function sendButton(
  parts: Parts,
  to: string,
  write: HTMLButtonElement,
): HTMLButtonElement {
  const send = button('Send', () => undefined, { className: 'primary small' });
  armOnce(send, {
    armedText: 'Send now?',
    armedLabel: `Send now, press again to send this reply to ${to}`,
    onConfirm: () => {
      const value = parts.text.value;
      if (isBusy(send) || isBusy(write)) return;
      if (!value.trim()) {
        parts.say('Write something to send first.');
        parts.text.focus();
        return;
      }
      clearTimeout(parts.timer);
      busy(send, true);
      parts.say('Sending…');
      parts.actions
        .send(parts.id, value)
        .then((next) => {
          if (parts.gone) return;
          parts.saved = '';
          parts.text.value = '';
          parts.box.hidden = true;
          parts.sent.textContent = sentNote(next);
          parts.sent.hidden = false;
          parts.start.focus();
          parts.say('Reply sent.');
        })
        .catch((error: unknown) => {
          // The host kept the text as the draft, so nothing typed is lost.
          parts.saved = value;
          parts.say(errorText(error));
        })
        .finally(() => busy(send, false));
    },
  });
  return send;
}

function discardButton(parts: Parts): HTMLButtonElement {
  const discard = button('Discard', () => undefined, {
    className: 'quiet small',
  });
  armOnce(discard, {
    armedText: 'Discard?',
    armedLabel: 'Discard, press again to delete this draft',
    onConfirm: () => {
      parts.text.value = '';
      save(parts);
      parts.box.hidden = true;
      parts.start.focus();
    },
  });
  return discard;
}

/**
 * The reply to the open message: a plain text field the AI can fill and
 * the user edits, saved as a draft while they type. Nothing goes out until
 * the user presses Send twice; the address comes from the message.
 */
export function createReplyBox(
  message: MailMessage,
  actions: ReplyActions,
): ReplyBox {
  const { reply } = message;
  const status = el('p', { className: 'mail-reply-status' });
  status.setAttribute('role', 'status');
  const text = el('textarea', {
    id: 'mail-reply-text',
    className: 'mail-reply-text',
    rows: 8,
    spellcheck: true,
    value: reply.draft ?? '',
  });
  const parts: Parts = {
    id: message.id,
    actions,
    text,
    box: el('div', { className: 'mail-reply', hidden: !reply.draft }),
    sent: el('p', {
      className: 'mail-meta',
      textContent: sentNote(reply),
      hidden: !reply.sentAt,
    }),
    start: button('Reply', () => open(parts), { className: 'quiet small' }),
    saved: reply.draft ?? '',
    gone: false,
    timer: undefined,
    say: (words) => {
      if (!parts.gone) status.textContent = words;
    },
  };
  const write = writeButton(parts);
  parts.box.append(
    el('label', {
      htmlFor: text.id,
      textContent: `Reply to ${senderLine(reply.to)}`,
    }),
    text,
    ...(reply.to.address === message.from.address
      ? []
      : [
          el('p', {
            className: 'mail-meta',
            textContent: `This message asks for replies to ${reply.to.address}, not to ${message.from.address || 'the sender'}.`,
          }),
        ]),
    el('p', {
      className: 'mail-meta',
      textContent: `Subject: ${reply.subject}`,
    }),
    el('p', {
      className: 'mail-meta',
      textContent: 'The message you answer goes out quoted below your reply.',
    }),
    el(
      'div',
      { className: 'mail-reply-actions' },
      discardButton(parts),
      sendButton(parts, reply.to.address, write),
    ),
  );
  text.addEventListener('input', () => {
    clearTimeout(parts.timer);
    parts.timer = setTimeout(() => save(parts), SAVE_AFTER_MS);
  });
  text.addEventListener('blur', () => save(parts));
  const element = el(
    'section',
    { className: 'mail-reply-area' },
    parts.sent,
    parts.box,
    status,
  );
  element.setAttribute('aria-label', 'Reply');
  return {
    element,
    starters: [parts.start, write],
    flush: () => save(parts),
    dispose() {
      if (parts.gone) return;
      save(parts);
      parts.gone = true;
    },
  };
}
