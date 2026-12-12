import {
  allRecipients,
  MAX_MAIL_REPLY_CHARS,
  type MailAddress,
  type MailMessage,
  type MailReply,
  type MailReplyHead,
  type MailReplyKind,
  type MailReplySend,
  type MailScheduled,
} from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { latestAnswer } from '../latest-answer.ts';
import { isBusy, setBusy } from './busy.ts';
import { createLaterMenu, laterWords } from './later-menu.ts';
import {
  createRecipientFields,
  markInvalid,
  readFields,
  recipientsPhrase,
  type RecipientFields,
} from './recipient-fields.ts';
import { senderLine, senderName } from './sender.ts';

/** What the reply box asks the host to do for its message. */
export interface ReplyActions {
  writeDraft(id: number): Promise<{ draft: string }>;
  /** A reply of `kind`: its fields by the message's headers. */
  reply(id: number, kind: MailReplyKind): Promise<MailReply>;
  saveDraft(
    id: number,
    draft: string | null,
    head: MailReplyHead,
  ): Promise<unknown>;
  send(asked: MailReplySend): Promise<MailReply>;
  /** Keeps the reply to go out at `sendAt`, in place of its draft. */
  scheduleReply(asked: MailReplySend, sendAt: string): Promise<MailScheduled>;
  /** The addresses To, Cc and Bcc can suggest, newest first. */
  addresses(): readonly MailAddress[];
}

export interface ReplyBox {
  readonly element: HTMLElement;
  /** The message it answers or forwards. */
  readonly messageId: number;
  /**
   * Shows the form as `kind`. Another kind than the one shown takes the
   * addresses the message's headers give for it and keeps the text.
   * `focus` puts the keyboard in it.
   */
  start(kind: MailReplyKind, focus: boolean): void;
  /** The reply as the form holds it now, for when the form comes back. */
  reply(): MailReply;
  /** Has the AI write the reply, as the form's Draft reply does. */
  writeDraft(): void;
  /** Saves what is typed now rather than after the pause. */
  flush(): void;
  /** Saves what is typed; the box is about to go. */
  dispose(): void;
}

export interface ReplyBoxOptions {
  actions: ReplyActions;
  /** Says what happened, in a status line that outlives the box. */
  say(words: string): void;
  /** That status line's id, which describes the recipient fields. */
  statusId: string;
  /**
   * The box is done: its mail went out (the host's reply after it), or it
   * was discarded.
   */
  closed(sent?: MailReply): void;
}

/** How long typing pauses before a draft is saved. */
const SAVE_AFTER_MS = 800;
/** How long Draft reply waits for the press that replaces typed text. */
const CONFIRM_MS = 3000;

/** The form's parts and where it stands. */
interface Parts {
  message: MailMessage;
  options: ReplyBoxOptions;
  kind: MailReplyKind;
  recipients: RecipientFields;
  text: HTMLTextAreaElement;
  title: HTMLElement;
  subject: HTMLElement;
  /** Says the message asks replies to go elsewhere. */
  asked: HTMLElement;
  /** What goes out below the user's words. */
  below: HTMLElement;
  write: HTMLButtonElement;
  box: HTMLElement;
  /** The subject and Reply-To the host last gave, kept while a kind loads. */
  shown: Pick<MailReply, 'subject' | 'replyTo'>;
  /** What the host holds, as `signature` writes it. */
  saved: string;
  /** The message is no longer shown: late answers change nothing. */
  gone: boolean;
  /**
   * The fields came from the host for the kind shown: a saved draft, or
   * an answer to `mail.reply`. Until then a start asks for them.
   */
  fetched: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const TITLES: Record<MailReplyKind, (from: string) => string> = {
  reply: (from) => `Reply to ${from}`,
  replyAll: (from) => `Reply all to ${from}’s message`,
  forward: (from) => `Forward ${from}’s message`,
};

/** The draft as it would be saved: null when there is nothing worth keeping. */
function draftOf(parts: Parts): { draft: string | null; head: MailReplyHead } {
  const head = { kind: parts.kind, ...parts.recipients.texts() };
  const text = parts.text.value;
  const addressed = [head.to, head.cc, head.bcc].some((field) => field.trim());
  const keep = text.trim() !== '' || (parts.kind === 'forward' && addressed);
  return { draft: keep ? text : null, head };
}

const signature = (draft: ReturnType<typeof draftOf>) => JSON.stringify(draft);

/** Saves the form when it differs from what the host holds. */
function save(parts: Parts): void {
  clearTimeout(parts.timer);
  parts.timer = undefined;
  const now = draftOf(parts);
  const said = signature(now);
  if (said === parts.saved) return;
  parts.saved = said;
  parts.options.actions.saveDraft(parts.message.id, now.draft, now.head).then(
    () => {
      if (!parts.gone && now.draft !== null) parts.options.say('Draft saved.');
    },
    (error: unknown) => parts.options.say(errorText(error)),
  );
}

const saveSoon = (parts: Parts) => {
  clearTimeout(parts.timer);
  parts.timer = setTimeout(() => save(parts), SAVE_AFTER_MS);
};

/** The words that change with the kind: title, subject and what goes below. */
function label(parts: Parts, reply: Pick<MailReply, 'subject' | 'replyTo'>) {
  const { message, kind } = parts;
  parts.shown = reply;
  parts.title.textContent = TITLES[kind](senderName(message));
  parts.subject.textContent = `Subject: ${reply.subject}`;
  const asked = kind !== 'forward' ? reply.replyTo : null;
  parts.asked.hidden = asked === null;
  parts.asked.textContent = asked
    ? `This message asks for replies to ${senderLine(asked)}, not to ${message.from.address || 'the sender'}.`
    : '';
  const files = message.attachments.map((file) => file.name);
  parts.below.textContent =
    kind !== 'forward'
      ? 'The message you answer goes out quoted below your reply.'
      : files.length > 0
        ? `The message goes out below your words, with its files: ${files.join(', ')}.`
        : 'The message goes out below your words.';
  parts.write.hidden = kind === 'forward';
}

/**
 * Has the AI write the draft; the field is read-only until it lands. Over
 * text the user wrote it asks for a second press, since the draft replaces it.
 */
function writeButton(current: () => Parts): HTMLButtonElement {
  let confirmUntil = 0;
  const write = button(
    'Draft reply',
    () => {
      const now = current();
      const { text, options } = now;
      if (isBusy(write)) return;
      if (text.value.trim() && Date.now() > confirmUntil) {
        confirmUntil = Date.now() + CONFIRM_MS;
        write.textContent = 'Replace draft?';
        options.say('Press again to replace your reply with a new draft.');
        setTimeout(() => (write.textContent = 'Draft reply'), CONFIRM_MS);
        return;
      }
      confirmUntil = 0;
      write.textContent = 'Draft reply';
      save(now);
      setBusy(write, true);
      text.readOnly = true;
      text.setAttribute('aria-busy', 'true');
      options.say('Writing a draft…');
      options.actions
        .writeDraft(now.message.id)
        .then(({ draft }) => {
          if (now.gone) return;
          text.value = draft;
          // The host kept the text; the kind and fields go with it now.
          now.saved = '';
          save(now);
          text.focus();
          options.say(
            'Draft written. Read it and change what you like before sending.',
          );
        })
        .catch((error: unknown) => options.say(errorText(error)))
        .finally(() => {
          setBusy(write, false);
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

/** Locks the fields while the mail goes out, so nothing typed is lost. */
function lock(parts: Parts, on: boolean): void {
  parts.recipients.lock(on);
  parts.text.readOnly = on;
  if (on) parts.text.setAttribute('aria-busy', 'true');
  else parts.text.removeAttribute('aria-busy');
}

/** The mail as it goes out, or what is wrong and where. */
function outgoing(
  parts: Parts,
): { send: MailReplySend } | { problem: string; field: HTMLElement } {
  const read = readFields(parts.recipients.texts());
  if ('problem' in read)
    return {
      problem: read.problem,
      field: parts.recipients.inputs[read.field],
    };
  const text = parts.text.value;
  if (parts.kind !== 'forward' && !text.trim())
    return { problem: 'Write something to send first.', field: parts.text };
  return {
    send: { id: parts.message.id, kind: parts.kind, ...read.recipients, text },
  };
}

/** The mail as it would go out, or undefined once it said what is wrong. */
function ready(parts: Parts): MailReplySend | undefined {
  const checked = outgoing(parts);
  if ('send' in checked) return checked.send;
  parts.options.say(checked.problem);
  markInvalid(checked.field);
  checked.field.focus();
  return undefined;
}

/**
 * Send later: a menu of times; the reply goes into Scheduled with what
 * the form holds, and the form closes.
 */
function sendLaterMenu(parts: Parts, send: HTMLButtonElement): HTMLElement {
  const { options } = parts;
  const menu = createLaterMenu({
    text: 'Send later',
    name: 'Send later',
    title: 'Pick when it goes out; it waits under Scheduled until then',
    within: () => parts.box.closest('.mail-pane'),
    choose: (at) => {
      if (isBusy(send) || isBusy(parts.write)) return;
      const asked = ready(parts);
      if (!asked) return;
      clearTimeout(parts.timer);
      setBusy(send, true);
      lock(parts, true);
      options.say('Scheduling…');
      options.actions
        .scheduleReply(asked, at.toISOString())
        .then((scheduled) => {
          options.say(
            `Scheduled for ${laterWords(new Date(scheduled.sendAt))}. It waits under Scheduled until then.`,
          );
          parts.gone = true;
          options.closed();
        })
        .catch((error: unknown) => options.say(errorText(error)))
        .finally(() => {
          setBusy(send, false);
          lock(parts, false);
        });
    },
  });
  return menu.element;
}

/** Sends on a second press, with what the form holds then. */
function sendButton(parts: Parts): HTMLButtonElement {
  const { options } = parts;
  const send = button('Send', () => undefined, { className: 'primary small' });
  armOnce(send, {
    armedText: 'Send now?',
    armedLabel: 'Send now, press again to send this mail',
    onConfirm: () => {
      if (isBusy(send) || isBusy(parts.write)) return;
      const asked = ready(parts);
      if (!asked) return;
      clearTimeout(parts.timer);
      setBusy(send, true);
      lock(parts, true);
      const forward = asked.kind === 'forward';
      options.say(forward ? 'Forwarding…' : 'Sending…');
      options.actions
        .send(asked)
        .then((next) => {
          // Said even when the user moved on meanwhile: it went out.
          const who = recipientsPhrase(allRecipients(asked));
          options.say(
            forward ? `Forwarded to ${who}.` : `Reply sent to ${who}.`,
          );
          parts.gone = true;
          options.closed(next);
        })
        .catch((error: unknown) => {
          // The host kept the form as the draft, so nothing typed is lost.
          parts.saved = signature(draftOf(parts));
          options.say(errorText(error));
        })
        .finally(() => {
          setBusy(send, false);
          lock(parts, false);
        });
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
      parts.recipients.set({ to: '', cc: '', bcc: '' });
      save(parts);
      parts.gone = true;
      parts.options.say('Draft discarded.');
      parts.options.closed();
    },
  });
  return discard;
}

/** Takes the fields the message's headers give a reply of `kind`, keeping the text. */
function switchKind(
  parts: Parts,
  kind: MailReplyKind,
  answers: ReturnType<typeof latestAnswer>,
): void {
  const { to } = parts.recipients.inputs;
  // A save waiting now would keep the old fields under the new kind.
  clearTimeout(parts.timer);
  const asked = answers.ask();
  parts.recipients.lock(true);
  parts.options.actions.reply(parts.message.id, kind).then(
    (reply) => {
      if (asked.stale()) return;
      parts.kind = kind;
      parts.fetched = true;
      parts.recipients.lock(false);
      parts.recipients.set(reply);
      label(parts, reply);
      save(parts);
      // A forward starts with nobody: the keyboard goes to To, unless the
      // user already began typing.
      if (
        document.activeElement === parts.text &&
        !parts.text.value &&
        !to.value.trim()
      )
        to.focus();
    },
    (error: unknown) => {
      if (asked.stale()) return;
      parts.recipients.lock(false);
      parts.options.say(errorText(error));
    },
  );
}

/**
 * The reply to, reply to all or forward of one message: To, Cc and Bcc
 * that suggest past senders, and a plain text field the AI can fill and
 * the user edits, all saved as a draft while they type. Nothing goes out
 * until the user presses Send twice, and only to the addresses the fields
 * hold; they start as the message's headers give them.
 */
export function createReplyBox(
  message: MailMessage,
  options: ReplyBoxOptions,
): ReplyBox {
  const { reply } = message;
  const text = el('textarea', {
    id: 'mail-reply-text',
    className: 'mail-reply-text',
    rows: 8,
    spellcheck: true,
    maxLength: MAX_MAIL_REPLY_CHARS,
    value: reply.draft ?? '',
  });
  const recipients = createRecipientFields({
    idPrefix: 'mail-reply',
    addresses: () => options.actions.addresses(),
  });
  recipients.set(reply);
  // A field at fault is described by the status line that says why.
  for (const field of Object.values(recipients.inputs))
    field.setAttribute('aria-describedby', options.statusId);
  const meta = (hidden = false) => el('p', { className: 'mail-meta', hidden });
  const title = el('p', {
    id: 'mail-reply-title',
    className: 'mail-reply-title',
  });
  const parts: Parts = {
    message,
    options,
    kind: reply.kind,
    recipients,
    text,
    title,
    subject: meta(),
    asked: meta(true),
    below: meta(),
    write: writeButton(() => parts),
    box: el('section', { className: 'mail-reply', hidden: true }),
    shown: reply,
    saved: signature({
      draft: reply.draft,
      head: { kind: reply.kind, to: reply.to, cc: reply.cc, bcc: reply.bcc },
    }),
    gone: false,
    fetched: reply.draft !== null,
    timer: undefined,
  };
  parts.box.setAttribute('aria-labelledby', title.id);
  const send = sendButton(parts);
  label(parts, reply);
  if (reply.draft !== null && reply.writtenBy)
    options.say(
      `Written by ${reply.writtenBy}. Check who it goes to and read it through before you send it.`,
    );
  parts.box.append(
    title,
    ...recipients.rows,
    parts.asked,
    parts.subject,
    el(
      'div',
      { className: 'mail-compose-row' },
      el('label', { htmlFor: text.id, textContent: 'Message' }),
      text,
    ),
    parts.below,
    el(
      'div',
      { className: 'mail-reply-actions' },
      parts.write,
      discardButton(parts),
      sendLaterMenu(parts, send),
      send,
    ),
  );
  for (const field of [...Object.values(recipients.inputs), text]) {
    field.addEventListener('input', () => saveSoon(parts));
    field.addEventListener('blur', () => save(parts));
  }
  const kinds = latestAnswer(() => !parts.gone);
  return {
    element: parts.box,
    messageId: message.id,
    start(kind, focus) {
      if (kind !== parts.kind || !parts.fetched) switchKind(parts, kind, kinds);
      parts.box.hidden = false;
      if (!focus) return;
      const { to } = recipients.inputs;
      (to.value.trim() ? text : to).focus();
    },
    reply: () => {
      const { draft, head } = draftOf(parts);
      return { ...reply, ...parts.shown, ...head, draft };
    },
    writeDraft: () => parts.write.click(),
    flush: () => save(parts),
    dispose() {
      if (parts.gone) return;
      save(parts);
      parts.gone = true;
      kinds.drop();
    },
  };
}
