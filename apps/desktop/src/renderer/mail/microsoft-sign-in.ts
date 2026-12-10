import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';

export interface MicrosoftSignIn {
  readonly element: HTMLElement;
  readonly button: HTMLButtonElement;
  /** Stops a sign-in that waits for the browser, quietly, as the view closes. */
  cancel(): void;
}

/**
 * Sign in with Microsoft, for Outlook.com and Microsoft 365, whose servers
 * take no app passwords. Main opens Microsoft's page in the browser and
 * connects the account once the user comes back; until then the button
 * says so and Cancel stops the wait.
 */
export function createMicrosoftSignIn({
  signIn,
  cancel,
}: {
  /** Resolves once the account is connected; rejects with words for the user. */
  signIn(): Promise<void>;
  cancel(): Promise<void>;
}): MicrosoftSignIn {
  let waiting = false;
  /** The view closed: the sign-in stops without telling the user it failed. */
  let closed = false;
  const status = el('p', { className: 'mail-form-status' });
  status.setAttribute('role', 'status');
  const stop = button(
    'Cancel',
    () => {
      if (waiting) void cancel();
    },
    { className: 'quiet', hidden: true },
  );
  const start = button('Sign in with Microsoft', () => {
    if (waiting) return;
    waiting = true;
    closed = false;
    start.setAttribute('aria-disabled', 'true');
    stop.hidden = false;
    status.textContent = 'Finish signing in in your browser…';
    void signIn()
      .then(() => {
        status.textContent = '';
      })
      .catch((error: unknown) => {
        status.textContent = closed ? '' : errorText(error);
      })
      .finally(() => {
        waiting = false;
        start.removeAttribute('aria-disabled');
        stop.hidden = true;
      });
  });
  const element = el(
    'div',
    { className: 'mail-microsoft' },
    el('p', {
      className: 'hint',
      textContent:
        'Outlook.com, Hotmail and Microsoft 365: sign in with Microsoft in your browser. Ariadne asks to read and send your mail.',
    }),
    el('div', { className: 'mail-form-actions' }, start, stop),
    status,
  );
  return {
    element,
    button: start,
    cancel() {
      if (!waiting) return;
      closed = true;
      void cancel();
    },
  };
}
