import {
  MAX_MAIL_FIELD_CHARS,
  MAX_MAIL_REPLY_CHARS,
  type MailAddress,
  type MailDraft,
  type MailNew,
  type MailScheduled,
} from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { isBusy, setBusy } from './busy.ts';
import { createDraftKeeper, type DraftKeeper } from './draft-keeper.ts';
import { createLaterMenu, laterWords } from './later-menu.ts';
import {
  createRecipientFields,
  markInvalid,
  sayInStatus,
  readFields,
  type RecipientFields,
} from './recipient-fields.ts';

/** What the compose box asks of the Mail view. */
export interface ComposeActions {
  sendNew(draft: MailNew): Promise<{ sentAt: string }>;
  /** Keeps the new mail to go out at `sendAt`, in place of its draft. */
  scheduleNew(draft: MailNew, sendAt: string): Promise<MailScheduled>;
  /** Keeps what is typed as a draft: a new one without `id`. */
  saveNewDraft(
    draft: Pick<MailDraft, 'to' | 'cc' | 'bcc' | 'subject' | 'text'> & {
      id?: string | undefined;
    },
  ): Promise<MailDraft>;
  deleteDraft(id: string): Promise<null>;
  /** The addresses To, Cc and Bcc can suggest, newest first. */
  addresses(): readonly MailAddress[];
  /**
   * The box is done: the mail went to `sentTo`, was scheduled (`said`
   * says for when), or was discarded.
   */
  composed(sentTo?: string[], said?: string): void;
}

export interface ComposeBox {
  readonly element: HTMLElement;
  /** Puts the keyboard in the first field still empty, else in the text. */
  focus(): void;
  /** Shows a kept draft in the fields, after keeping what they held. */
  load(draft: MailDraft): void;
  /** The kept draft the fields hold, if any. */
  draftId(): string | undefined;
  /** Keeps what is typed now, as when the view hides. */
  flush(): void;
}

/** The fields of a new mail. */
interface Fields {
  recipients: RecipientFields;
  subject: HTMLInputElement;
  text: HTMLTextAreaElement;
  /** A mail is on its way: the fields are read-only until it lands. */
  sending: boolean;
  say(words: string): void;
  /** Keeps what is typed as a draft in the workspace. */
  keeper: DraftKeeper;
}

/** Makes the fields read-only while a mail goes out, so nothing typed is lost. */
function lock(fields: Fields, on: boolean): void {
  fields.sending = on;
  fields.recipients.lock(on);
  for (const field of [fields.subject, fields.text]) {
    field.readOnly = on;
    if (on) field.setAttribute('aria-busy', 'true');
    else field.removeAttribute('aria-busy');
  }
}

/** The draft as the host takes it, or what is wrong and where. */
function draftOf(
  fields: Pick<Fields, 'recipients' | 'subject' | 'text'>,
): { draft: MailNew } | { problem: string; field: HTMLElement } {
  const read = readFields(fields.recipients.texts());
  if ('problem' in read)
    return {
      problem: read.problem,
      field: fields.recipients.inputs[read.field],
    };
  if (!fields.text.value.trim())
    return { problem: 'Write something to send first.', field: fields.text };
  return {
    draft: {
      ...read.recipients,
      subject: fields.subject.value,
      text: fields.text.value,
    },
  };
}

function clear(fields: Fields): void {
  fields.recipients.set({ to: '', cc: '', bcc: '' });
  fields.subject.value = '';
  fields.text.value = '';
  fields.say('');
  fields.keeper.forget();
}

/** What the fields hold, as a draft keeps it. */
function typed(fields: Pick<Fields, 'recipients' | 'subject' | 'text'>) {
  return {
    ...fields.recipients.texts(),
    subject: fields.subject.value,
    text: fields.text.value,
  };
}

/** The mail as it would go out, or undefined once it said what is wrong. */
function ready(fields: Fields): MailNew | undefined {
  const checked = draftOf(fields);
  if ('draft' in checked) return checked.draft;
  fields.say(checked.problem);
  markInvalid(checked.field);
  checked.field.focus();
  return undefined;
}

/**
 * Sends or schedules what the fields hold, keeping a draft on its way
 * first so the one that goes takes it along. What was typed stays in the
 * fields when it fails, to try again.
 */
function goOut<T>(
  fields: Fields,
  send: HTMLButtonElement,
  {
    saying,
    out,
    done,
  }: {
    saying: string;
    out(draft: MailNew): Promise<T>;
    done(draft: MailNew, answer: T): void;
  },
): void {
  if (isBusy(send)) return;
  const checked = ready(fields);
  if (!checked) return;
  setBusy(send, true);
  lock(fields, true);
  fields.say(saying);
  let draft = checked;
  fields.keeper
    .settle()
    .then(() => {
      const draftId = fields.keeper.id();
      draft = draftId === undefined ? draft : { ...draft, draftId };
      return out(draft);
    })
    .then((answer) => {
      lock(fields, false);
      clear(fields);
      done(draft, answer);
    })
    .catch((error: unknown) => {
      lock(fields, false);
      fields.say(errorText(error));
    })
    .finally(() => setBusy(send, false));
}

/** Sends on a second press, with what the fields hold then. */
function sendButton(
  fields: Fields,
  actions: ComposeActions,
): HTMLButtonElement {
  const send = button('Send', () => undefined, { className: 'primary small' });
  armOnce(send, {
    armedText: 'Send now?',
    armedLabel: 'Send now, press again to send this mail',
    onConfirm: () =>
      goOut(fields, send, {
        saying: 'Sending…',
        out: (draft) => actions.sendNew(draft),
        done: (draft) =>
          actions.composed([...draft.to, ...draft.cc, ...draft.bcc]),
      }),
  });
  return send;
}

/** Send later: a menu of times; the mail goes into Scheduled. */
function sendLaterMenu(
  fields: Fields,
  actions: ComposeActions,
  send: HTMLButtonElement,
): HTMLElement {
  return createLaterMenu({
    text: 'Send later',
    name: 'Send later',
    title: 'Pick when it goes out; it waits under Scheduled until then',
    within: () => send.closest('.mail-pane'),
    choose: (at) =>
      goOut(fields, send, {
        saying: 'Scheduling…',
        out: (draft) => actions.scheduleNew(draft, at.toISOString()),
        done: (_draft, scheduled) =>
          actions.composed(
            undefined,
            `Scheduled for ${laterWords(new Date(scheduled.sendAt))}. It waits under Scheduled until then.`,
          ),
      }),
  }).element;
}

function discardButton(
  fields: Fields,
  actions: ComposeActions,
): HTMLButtonElement {
  const discard = button('Discard', () => undefined, {
    className: 'quiet small',
  });
  armOnce(discard, {
    armedText: 'Discard?',
    armedLabel: 'Discard, press again to delete this mail',
    onConfirm: () => {
      if (fields.sending) {
        fields.say('Wait until the mail is sent.');
        return;
      }
      fields.keeper.discard();
      clear(fields);
      actions.composed();
    },
  });
  return discard;
}

function labelled(text: string, field: HTMLElement): HTMLElement {
  return el(
    'div',
    { className: 'mail-compose-row' },
    el('label', { htmlFor: field.id, textContent: text }),
    field,
  );
}

/**
 * A new mail: To, Cc, Bcc, Subject and the text, in place of the open
 * message. The address fields suggest people the inbox holds mail from.
 * Nothing goes out until the user presses Send twice, and only to the
 * addresses in those fields. What is typed stays while the view lives,
 * also when a message is opened meanwhile.
 */
export function createComposeBox(actions: ComposeActions): ComposeBox {
  const status = el('p', {
    id: 'mail-compose-status',
    className: 'mail-reply-status',
  });
  status.setAttribute('role', 'status');
  const recipients = createRecipientFields({
    idPrefix: 'mail-compose',
    addresses: () => actions.addresses(),
  });
  const fields: Fields = {
    recipients,
    subject: el('input', {
      id: 'mail-compose-subject',
      className: 'field',
      type: 'text',
      maxLength: MAX_MAIL_FIELD_CHARS,
    }),
    text: el('textarea', {
      id: 'mail-compose-text',
      className: 'field mail-compose-text',
      rows: 12,
      spellcheck: true,
      maxLength: MAX_MAIL_REPLY_CHARS,
    }),
    sending: false,
    say: (words) => sayInStatus(status, words),
    keeper: createDraftKeeper({
      save: (draft) => actions.saveNewDraft(draft),
      remove: (id) => actions.deleteDraft(id),
      typed: () => typed(fields),
      onError: (error) => fields.say(`Not kept: ${errorText(error)}`),
    }),
  };
  const send = sendButton(fields, actions);
  const element = el(
    'section',
    { className: 'mail-pane mail-compose' },
    el('h2', { className: 'mail-subject', textContent: 'New mail' }),
    ...recipients.rows,
    labelled('Subject', fields.subject),
    labelled('Message', fields.text),
    el(
      'div',
      { className: 'mail-reply-actions' },
      discardButton(fields, actions),
      sendLaterMenu(fields, actions, send),
      send,
    ),
    status,
  );
  element.setAttribute('aria-label', 'New mail');
  const { to } = recipients.inputs;
  for (const field of [
    ...Object.values(recipients.inputs),
    fields.subject,
    fields.text,
  ]) {
    field.setAttribute('aria-describedby', status.id);
    // Kept a moment after typing stops, and at once on leaving a field.
    field.addEventListener('input', () => {
      if (!fields.sending) fields.keeper.typed();
    });
    field.addEventListener('blur', () => {
      if (!fields.sending) fields.keeper.flush();
    });
  }
  return {
    element,
    focus() {
      const empty = [to, fields.subject].find((field) => !field.value.trim());
      (empty ?? fields.text).focus();
    },
    load(draft) {
      if (fields.sending) {
        fields.say('Wait until the mail is sent.');
        return;
      }
      fields.keeper.flush();
      recipients.set(draft);
      fields.subject.value = draft.subject;
      fields.text.value = draft.text;
      fields.say(
        draft.writtenBy
          ? `Written by ${draft.writtenBy}. Read it through before you send it.`
          : '',
      );
      fields.keeper.follow(draft.id, typed(fields));
    },
    draftId: () => fields.keeper.id(),
    flush: () => {
      if (!fields.sending) fields.keeper.flush();
    },
  };
}
