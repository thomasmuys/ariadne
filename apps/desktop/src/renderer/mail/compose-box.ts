import {
  MAX_MAIL_FIELD_CHARS,
  MAX_MAIL_RECIPIENTS,
  MAX_MAIL_REPLY_CHARS,
  type MailAddress,
  type MailNew,
} from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createSuggestionList } from '../suggestion-list.ts';
import {
  readRecipients,
  splitRecipients,
  suggestAddresses,
  withRecipient,
} from './address-book.ts';
import { isBusy, setBusy } from './busy.ts';

/** What the compose box asks of the Mail view. */
export interface ComposeActions {
  sendNew(draft: MailNew): Promise<{ sentAt: string }>;
  /** The addresses To can suggest, newest first. */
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
  to: HTMLInputElement;
  subject: HTMLInputElement;
  text: HTMLTextAreaElement;
  /** A mail is on its way: the fields are read-only until it lands. */
  sending: boolean;
  say(words: string): void;
}

/** Makes the fields read-only while a mail goes out, so nothing typed is lost. */
function lock(fields: Fields, on: boolean): void {
  fields.sending = on;
  for (const field of [fields.to, fields.subject, fields.text]) {
    field.readOnly = on;
    if (on) field.setAttribute('aria-busy', 'true');
    else field.removeAttribute('aria-busy');
  }
}

/** Marks the field at fault until it is typed in, with the status as its description. */
function markInvalid(field: HTMLElement): void {
  field.setAttribute('aria-invalid', 'true');
  field.addEventListener('input', () => field.removeAttribute('aria-invalid'), {
    once: true,
  });
}

/** Who a mail went to, as one phrase. */
export function recipientsPhrase(addresses: readonly string[]): string {
  const [first = '', ...rest] = addresses;
  if (rest.length === 0) return first;
  return `${first} and ${rest.length} more`;
}

/** The To field: addresses cut by commas, with past senders suggested. */
function toField(actions: ComposeActions): {
  to: HTMLInputElement;
  wrap: HTMLElement;
} {
  const to = el('input', {
    id: 'mail-compose-to',
    className: 'field',
    type: 'text',
    autocomplete: 'off',
    spellcheck: false,
    placeholder: 'name@example.com',
  });
  const list = el('ul', {
    id: 'mail-compose-suggestions',
    className: 'menu mail-suggestions',
  });
  const pick = (address: string) => {
    to.value = withRecipient(to.value, address);
    suggestions.close();
  };
  const suggestions = createSuggestionList<MailAddress>({
    input: to,
    list,
    suggest: (text) => {
      const { done, typing } = splitRecipients(text);
      return suggestAddresses(actions.addresses(), typing, done);
    },
    draw: ({ name, address }) => [
      ...(name ? [el('span', { textContent: name })] : []),
      el('span', {
        className: 'mail-suggestion-address',
        textContent: address,
      }),
    ],
    choose: (entry) => pick(entry.address),
  });
  to.addEventListener('input', () => suggestions.update());
  to.addEventListener('blur', () => suggestions.close());
  to.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.move(event.key === 'ArrowDown' ? 1 : -1))
        event.preventDefault();
      return;
    }
    const picked = suggestions.highlighted();
    if ((event.key === 'Enter' || event.key === 'Tab') && picked) {
      event.preventDefault();
      pick(picked.address);
      return;
    }
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      suggestions.close();
    }
  });
  return { to, wrap: el('div', { className: 'mail-compose-to' }, to, list) };
}

/** The draft as the host takes it, or what is wrong and where. */
export function draftOf(
  fields: Pick<Fields, 'to' | 'subject' | 'text'>,
): { draft: MailNew } | { problem: string; field: HTMLElement } {
  const { addresses, bad } = readRecipients(fields.to.value);
  const wrong = (problem: string, field: HTMLElement) => ({ problem, field });
  if (bad.length > 0)
    return wrong(
      `${bad.length === 1 ? 'This is' : 'These are'} not a mail address: ${bad.join(', ')}.`,
      fields.to,
    );
  if (addresses.length === 0)
    return wrong('Add an address to send to.', fields.to);
  if (addresses.length > MAX_MAIL_RECIPIENTS)
    return wrong(
      `A mail can go to at most ${MAX_MAIL_RECIPIENTS} addresses.`,
      fields.to,
    );
  if (!fields.text.value.trim())
    return wrong('Write something to send first.', fields.text);
  return {
    draft: {
      to: addresses,
      subject: fields.subject.value,
      text: fields.text.value,
    },
  };
}

function clear(fields: Fields): void {
  fields.to.value = '';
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
          actions.composed(draft.to);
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

function labelled(
  text: string,
  control: HTMLElement,
  field: HTMLElement = control,
): HTMLElement {
  return el(
    'div',
    { className: 'mail-compose-row' },
    el('label', { htmlFor: field.id, textContent: text }),
    control,
  );
}

/**
 * A new mail: To, Subject and the text, in place of the open message. To
 * suggests people the inbox holds mail from. Nothing goes out until the
 * user presses Send twice, and only to the addresses in To. What is typed
 * stays while the view lives, also when a message is opened meanwhile.
 */
export function createComposeBox(actions: ComposeActions): ComposeBox {
  const status = el('p', {
    id: 'mail-compose-status',
    className: 'mail-reply-status',
  });
  status.setAttribute('role', 'status');
  const { to, wrap } = toField(actions);
  const fields: Fields = {
    to,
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
    labelled('To', wrap, to),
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
  for (const field of [to, fields.subject, fields.text])
    field.setAttribute('aria-describedby', status.id);
  return {
    element,
    focus() {
      const empty = [to, fields.subject].find((field) => !field.value.trim());
      (empty ?? fields.text).focus();
    },
  };
}
