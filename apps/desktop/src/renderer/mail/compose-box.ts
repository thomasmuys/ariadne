import {
  MAX_MAIL_FIELD_CHARS,
  MAX_MAIL_REPLY_CHARS,
  type MailAddress,
  type MailNew,
} from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { isBusy, setBusy } from './busy.ts';
import {
  createRecipientFields,
  markInvalid,
  readFields,
  type RecipientFields,
} from './recipient-fields.ts';

/** What the compose box asks of the Mail view. */
export interface ComposeActions {
  sendNew(draft: MailNew): Promise<{ sentAt: string }>;
  /** The addresses To, Cc and Bcc can suggest, newest first. */
  addresses(): readonly MailAddress[];
  /** The box is done: the mail went to `sentTo`, or was discarded. */
  composed(sentTo?: string[]): void;
}

export interface ComposeBox {
  readonly element: HTMLElement;
  /** Puts the keyboard in the first field still empty, else in the text. */
  focus(): void;
}

/** The fields of a new mail. */
interface Fields {
  recipients: RecipientFields;
  subject: HTMLInputElement;
  text: HTMLTextAreaElement;
  /** A mail is on its way: the fields are read-only until it lands. */
  sending: boolean;
  say(words: string): void;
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
export function draftOf(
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
    onConfirm: () => {
      if (isBusy(send)) return;
      const checked = draftOf(fields);
      if ('problem' in checked) {
        fields.say(checked.problem);
        markInvalid(checked.field);
        checked.field.focus();
        return;
      }
      const { draft } = checked;
      setBusy(send, true);
      lock(fields, true);
      fields.say('Sending…');
      actions
        .sendNew(draft)
        .then(() => {
          lock(fields, false);
          clear(fields);
          actions.composed([...draft.to, ...draft.cc, ...draft.bcc]);
        })
        // What was typed stays in the fields, to send again.
        .catch((error: unknown) => {
          lock(fields, false);
          fields.say(errorText(error));
        })
        .finally(() => setBusy(send, false));
    },
  });
  return send;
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
    say: (words) => (status.textContent = words),
  };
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
      sendButton(fields, actions),
    ),
    status,
  );
  element.setAttribute('aria-label', 'New mail');
  const { to } = recipients.inputs;
  for (const field of [
    ...Object.values(recipients.inputs),
    fields.subject,
    fields.text,
  ])
    field.setAttribute('aria-describedby', status.id);
  return {
    element,
    focus() {
      const empty = [to, fields.subject].find((field) => !field.value.trim());
      (empty ?? fields.text).focus();
    },
  };
}
