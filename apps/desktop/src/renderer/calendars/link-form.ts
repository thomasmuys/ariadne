import { CalendarUrl, type Calendar } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';

export interface LinkFormOptions {
  /** The form's class, for its place in the dialog. */
  className: string;
  /** The field's label, such as "Calendar link". */
  label: string;
  /** The button's text, and what it says while the link is fetched. */
  action: string;
  busy: string;
  /** Says what happened, or what went wrong, in the dialog. */
  tell(text: string, problem?: boolean): void;
  /** Sends the link to the host; resolves once its first fetch is done. */
  send(url: string): Promise<Calendar>;
  /** Takes the calendar the host answered with. */
  sent(calendar: Calendar): void;
}

/**
 * A field for a calendar's ICS link and a button that sends it: to add a
 * calendar, or to give one restored from a backup its link again.
 */
export function linkForm({
  className,
  label,
  action,
  busy,
  tell,
  send,
  sent,
}: LinkFormOptions): { form: HTMLFormElement; link: HTMLInputElement } {
  const link = el('input', {
    type: 'url',
    className: 'calendar-new-link',
    placeholder: 'https://… or webcal://…',
    required: true,
  });
  const submit = el('button', {
    type: 'submit',
    className: 'primary',
    textContent: action,
  });
  let sending = false;
  const form = el(
    'form',
    { className },
    el('label', {}, el('span', { textContent: label }), link),
    submit,
  );
  // The browser's own check would refuse webcal:// links.
  form.noValidate = true;
  // A pasted link, or one being sent, holds redraws that would drop it.
  const holdWhileTyped = () => {
    if (sending || link.value.trim() !== '') link.dataset.typed = 'true';
    else delete link.dataset.typed;
  };
  link.addEventListener('input', holdWhileTyped);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (sending) return;
    const typed = link.value.trim();
    const parsed = CalendarUrl.safeParse(typed);
    if (!parsed.success) {
      tell(parsed.error.issues[0]?.message ?? 'Paste a calendar link.', true);
      link.focus();
      return;
    }
    sending = true;
    holdWhileTyped();
    // Stays enabled, so the focus stays on it while the calendar loads.
    submit.setAttribute('aria-disabled', 'true');
    submit.textContent = busy;
    tell('Fetching the calendar…');
    send(parsed.data)
      .then(
        (calendar) => {
          // Keep a link typed meanwhile.
          if (link.value.trim() === typed) link.value = '';
          sending = false;
          holdWhileTyped();
          sent(calendar);
        },
        (error: unknown) => tell(errorText(error), true),
      )
      .finally(() => {
        sending = false;
        holdWhileTyped();
        submit.removeAttribute('aria-disabled');
        submit.textContent = action;
      });
  });
  return { form, link };
}
