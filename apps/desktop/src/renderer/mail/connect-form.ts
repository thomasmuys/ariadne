import { MailLogin, type MailAccount } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';

export interface ConnectForm {
  readonly element: HTMLFormElement;
  /** Fills the form with a known account, keeping what the user is typing. */
  show(account: MailAccount | null, problem?: string): void;
  focus(): void;
}

const DEFAULT_PORT = 993;

function field(
  id: string,
  label: string,
  props: Partial<HTMLInputElement>,
): { input: HTMLInputElement; row: HTMLElement } {
  const input = el('input', {
    id,
    autocomplete: 'off',
    spellcheck: false,
    ...props,
  });
  const row = el(
    'div',
    { className: 'mail-field' },
    el('label', { htmlFor: id, textContent: label }),
    input,
  );
  return { input, row };
}

/** What to fix, by the field a check refused. */
function loginProblem(field: PropertyKey | undefined): string {
  if (field === 'host') return 'Give the IMAP server, like imap.gmail.com.';
  if (field === 'port')
    return 'Give a port from 1 to 65535; most servers use 993.';
  if (field === 'user')
    return 'Give your user name, usually your mail address.';
  return 'Give the app password.';
}

/**
 * The form that connects a mail account: the IMAP server, the user name and
 * an app password. The password goes to the app, which keeps it in the OS
 * keychain; the field is cleared as soon as it is sent.
 */
export function createConnectForm({
  connect,
}: {
  connect(login: MailLogin): Promise<void>;
}): ConnectForm {
  const host = field('mail-host', 'IMAP server', {
    placeholder: 'imap.gmail.com',
    inputMode: 'url',
  });
  const port = field('mail-port', 'Port', {
    type: 'number',
    min: '1',
    max: '65535',
    value: String(DEFAULT_PORT),
  });
  const user = field('mail-user', 'User name', {
    placeholder: 'you@example.com',
  });
  const password = field('mail-password', 'App password', {
    type: 'password',
  });
  const submit = el('button', {
    type: 'submit',
    className: 'primary',
    textContent: 'Connect',
  });
  const status = el('p', { className: 'mail-form-status' });
  status.setAttribute('role', 'status');
  // `noValidate`: the browser's own bubble would block the form before it
  // can say what to fix.
  const element = el(
    'form',
    { className: 'mail-connect', noValidate: true },
    el('h2', {
      className: 'mail-connect-title',
      textContent: 'Connect your mail',
    }),
    el('p', {
      className: 'hint',
      textContent:
        'Ariadne reads your inbox over IMAP. Gmail, iCloud and Fastmail need an app password, made in your account’s security settings. Outlook.com can’t connect this way yet.',
    }),
    el('div', { className: 'mail-server' }, host.row, port.row),
    user.row,
    password.row,
    el('div', { className: 'mail-form-actions' }, submit),
    status,
  );
  element.setAttribute('aria-labelledby', 'mail-connect-title');
  element.querySelector('h2')?.setAttribute('id', 'mail-connect-title');

  let busy = false;
  element.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    const parsed = MailLogin.safeParse({
      account: {
        host: host.input.value.trim(),
        port: Number(port.input.value) || DEFAULT_PORT,
        user: user.input.value.trim(),
      },
      password: password.input.value,
    });
    if (!parsed.success) {
      status.textContent = loginProblem(parsed.error.issues[0]?.path[1]);
      return;
    }
    const login = parsed.data;
    // The password lives on only in the request on its way to the app.
    password.input.value = '';
    busy = true;
    submit.setAttribute('aria-disabled', 'true');
    status.textContent = 'Connecting…';
    void connect(login)
      .then(() => {
        status.textContent = '';
      })
      .catch((error: unknown) => {
        status.textContent = errorText(error);
        password.input.focus();
      })
      .finally(() => {
        busy = false;
        submit.removeAttribute('aria-disabled');
      });
  });

  return {
    element,
    show(account, problem) {
      if (account && !element.contains(document.activeElement)) {
        host.input.value = account.host;
        port.input.value = String(account.port);
        user.input.value = account.user;
      }
      if (problem !== undefined) status.textContent = problem;
    },
    focus() {
      (host.input.value ? password.input : host.input).focus();
    },
  };
}
