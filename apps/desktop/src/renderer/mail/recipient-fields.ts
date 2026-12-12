import {
  allRecipients,
  formatMailRecipient,
  parseMailRecipient,
  MAX_MAIL_RECIPIENT_FIELD_CHARS,
  MAX_MAIL_RECIPIENTS,
  type MailAddress,
  type MailRecipients,
  type MailReplyHead,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { createSuggestionList } from '../suggestion-list.ts';
import {
  readRecipients,
  splitRecipients,
  suggestAddresses,
  withRecipient,
} from './address-book.ts';

/** The three fields a mail's recipients are typed in. */
export type RecipientField = 'to' | 'cc' | 'bcc';

/** What each field holds, as typed. */
export type RecipientTexts = Pick<MailReplyHead, RecipientField>;

export interface RecipientFields {
  /** The To row with its Cc and Bcc buttons, then the Cc and Bcc rows. */
  readonly rows: HTMLElement[];
  readonly inputs: Record<RecipientField, HTMLInputElement>;
  /** Fills the fields; Cc and Bcc show only when they hold something. */
  set(texts: RecipientTexts): void;
  texts(): RecipientTexts;
  /** Read-only while a mail goes out, so nothing typed is lost. */
  lock(on: boolean): void;
}

const LABELS: Record<RecipientField, string> = {
  to: 'To',
  cc: 'Cc',
  bcc: 'Bcc',
};

const TITLES: Record<'cc' | 'bcc', string> = {
  cc: 'Add people who get a copy',
  bcc: 'Add people who get a copy the others don’t see',
};

/**
 * The addresses in To, Cc and Bcc, or what is wrong and in which field: an
 * entry that is not an address, nobody to send to, or more than a mail can
 * go to.
 */
export function readFields(
  texts: RecipientTexts,
): { recipients: MailRecipients } | { problem: string; field: RecipientField } {
  const fields: RecipientField[] = ['to', 'cc', 'bcc'];
  const read = fields.map((field) => readRecipients(texts[field]));
  const at = read.findIndex(({ bad }) => bad.length > 0);
  const wrong = read[at]?.bad;
  if (wrong)
    return {
      problem: `${wrong.length === 1 ? 'This is' : 'These are'} not a mail address: ${wrong.join(', ')}.`,
      field: fields[at] ?? 'to',
    };
  const [to = [], cc = [], bcc = []] = read.map(({ addresses }) => addresses);
  const recipients = { to, cc, bcc };
  const count = allRecipients(recipients).length;
  if (count === 0)
    return { problem: 'Add an address to send to.', field: 'to' };
  if (count > MAX_MAIL_RECIPIENTS)
    return {
      problem: `A mail can go to at most ${MAX_MAIL_RECIPIENTS} addresses.`,
      field: 'to',
    };
  return { recipients };
}

/**
 * Marks the field at fault until it is typed in (docs/design.md, Field), and
 * the status line that describes it, which says why, as a problem
 * (`data-state="error"`) until it says something else.
 */
export function markInvalid(field: HTMLElement): void {
  const id = field.getAttribute('aria-describedby');
  const status = id ? document.getElementById(id) : null;
  field.setAttribute('aria-invalid', 'true');
  if (status) status.dataset.state = 'error';
  field.addEventListener(
    'input',
    () => {
      field.removeAttribute('aria-invalid');
      if (status) delete status.dataset.state;
    },
    { once: true },
  );
}

/** Writes `words` in the status line, as news rather than a problem. */
export function sayInStatus(status: HTMLElement, words: string): void {
  status.textContent = words;
  delete status.dataset.state;
}

/** Who a mail went to, as one phrase. */
export function recipientsPhrase(addresses: readonly string[]): string {
  const [entry = '', ...rest] = addresses;
  const first = parseMailRecipient(entry)?.address ?? entry;
  if (rest.length === 0) return first;
  return `${first} and ${rest.length} more`;
}

/** One field, its suggestions of past senders, and the row it sits in. */
function recipientInput({
  id,
  field,
  addresses,
  taken,
}: {
  id: string;
  field: RecipientField;
  addresses(): readonly MailAddress[];
  /** Addresses already in the other fields, which it doesn't suggest. */
  taken(): string[];
}): { input: HTMLInputElement; wrap: HTMLElement } {
  const input = el('input', {
    id,
    className: 'field',
    type: 'text',
    autocomplete: 'off',
    spellcheck: false,
    maxLength: MAX_MAIL_RECIPIENT_FIELD_CHARS,
    placeholder: field === 'to' ? 'name@example.com' : '',
  });
  const list = el('ul', {
    id: `${id}-suggestions`,
    className: 'menu mail-suggestions',
  });
  const pick = (person: MailAddress) => {
    input.value = withRecipient(input.value, formatMailRecipient(person));
    suggestions.close();
    input.dispatchEvent(new Event('input'));
  };
  const suggestions = createSuggestionList<MailAddress>({
    input,
    list,
    suggest: (text) => {
      const { done, typing } = splitRecipients(text);
      return suggestAddresses(addresses(), typing, [...done, ...taken()]);
    },
    draw: ({ name, address }) => [
      ...(name ? [el('span', { textContent: name })] : []),
      el('span', {
        className: 'mail-suggestion-address',
        textContent: address,
      }),
    ],
    choose: pick,
  });
  input.addEventListener('input', () => suggestions.update());
  input.addEventListener('blur', () => suggestions.close());
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.move(event.key === 'ArrowDown' ? 1 : -1))
        event.preventDefault();
      return;
    }
    const picked = suggestions.highlighted();
    if ((event.key === 'Enter' || event.key === 'Tab') && picked) {
      event.preventDefault();
      pick(picked);
      return;
    }
    if (event.key === 'Escape' && !list.hidden) {
      // The list closes, not the form around it.
      event.preventDefault();
      event.stopPropagation();
      suggestions.close();
    }
  });
  return {
    input,
    wrap: el('div', { className: 'mail-compose-to' }, input, list),
  };
}

/**
 * To, Cc and Bcc for a new mail or a reply, each suggesting people the
 * inbox holds mail from as the user types, cut by commas. Cc and Bcc stay
 * behind a button each until they are wanted or hold something.
 */
export function createRecipientFields({
  idPrefix,
  addresses,
}: {
  /** Field ids are `<idPrefix>-to`, `-cc` and `-bcc`. */
  idPrefix: string;
  addresses(): readonly MailAddress[];
}): RecipientFields {
  const others = (except: RecipientField) => () =>
    (['to', 'cc', 'bcc'] as const)
      .filter((field) => field !== except)
      .flatMap((field) => readRecipients(inputs[field].value).addresses);
  const make = (field: RecipientField) => {
    const { input, wrap } = recipientInput({
      id: `${idPrefix}-${field}`,
      field,
      addresses,
      taken: others(field),
    });
    const head = el(
      'div',
      { className: 'mail-compose-head' },
      el('label', { htmlFor: input.id, textContent: LABELS[field] }),
    );
    const row = el('div', { className: 'mail-compose-row' }, head, wrap);
    return { input, row, head };
  };
  const made = { to: make('to'), cc: make('cc'), bcc: make('bcc') };
  const inputs = {
    to: made.to.input,
    cc: made.cc.input,
    bcc: made.bcc.input,
  };
  const rows = { to: made.to.row, cc: made.cc.row, bcc: made.bcc.row };
  const reveal = (field: 'cc' | 'bcc') =>
    button(
      LABELS[field],
      () => {
        setShown(field, true);
        inputs[field].focus();
      },
      { className: 'quiet small', title: TITLES[field] },
    );
  const shows = { cc: reveal('cc'), bcc: reveal('bcc') };
  const setShown = (field: 'cc' | 'bcc', on: boolean) => {
    rows[field].hidden = !on;
    shows[field].hidden = on;
  };
  made.to.head.append(
    el('div', { className: 'mail-compose-more' }, shows.cc, shows.bcc),
  );
  const set = (texts: RecipientTexts) => {
    for (const field of ['to', 'cc', 'bcc'] as const)
      inputs[field].value = texts[field];
    setShown('cc', texts.cc.trim() !== '');
    setShown('bcc', texts.bcc.trim() !== '');
  };
  set({ to: '', cc: '', bcc: '' });
  return {
    rows: [rows.to, rows.cc, rows.bcc],
    inputs,
    set,
    texts: () => ({
      to: inputs.to.value,
      cc: inputs.cc.value,
      bcc: inputs.bcc.value,
    }),
    lock(on) {
      for (const input of Object.values(inputs)) {
        input.readOnly = on;
        if (on) input.setAttribute('aria-busy', 'true');
        else input.removeAttribute('aria-busy');
      }
    },
  };
}
