import { MailLogin, type MailAccount } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createMicrosoftSignIn } from './microsoft-sign-in.ts';

export interface ConnectForm {
  readonly element: HTMLFormElement;
  /** Fills the form with a known account, keeping what the user is typing. */
  show(account: MailAccount | null, problem?: string): void;
  focus(): void;
  /** Stops a Microsoft sign-in that waits for the browser. */
  cancel(): void;
}

const DEFAULT_PORT = 993;
const DEFAULT_SMTP_PORT = 465;

/** The SMTP server most providers pair with an IMAP server: imap.x → smtp.x. */
export function smtpFor(imapHost: string): string {
  const host = imapHost.trim();
  return /^imap\./i.test(host) ? `smtp.${host.slice(5)}` : host;
}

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
  if (field === 'smtp')
    return 'Give the SMTP server replies go out through, like smtp.gmail.com, and its port (465 or 587).';
  return 'Give the app password.';
}

/** The IMAP form's fields; the SMTP server follows the IMAP one until typed. */
function serverFields() {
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
  const smtpHost = field('mail-smtp-host', 'SMTP server', {
    placeholder: 'smtp.gmail.com',
    inputMode: 'url',
  });
  const smtpPort = field('mail-smtp-port', 'Port', {
    type: 'number',
    min: '1',
    max: '65535',
    value: String(DEFAULT_SMTP_PORT),
  });
  // Follows the IMAP server until the user types one of their own.
  let smtpTyped = false;
  smtpHost.input.addEventListener('input', () => (smtpTyped = true));
  host.input.addEventListener('input', () => {
    if (!smtpTyped) smtpHost.input.value = smtpFor(host.input.value);
  });
  const user = field('mail-user', 'User name', {
    placeholder: 'you@example.com',
  });
  const password = field('mail-password', 'App password', {
    type: 'password',
  });
  return { host, port, smtpHost, smtpPort, user, password };
}

/**
 * The form that connects a mail account: Sign in with Microsoft, or the
 * IMAP server, the user name and an app password. The password goes to
 * the app, which keeps it in the OS keychain; the field is cleared as soon
 * as it is sent.
 */
export function createConnectForm({
  connect,
  signInWithMicrosoft,
  cancelMicrosoft,
}: {
  connect(login: MailLogin): Promise<void>;
  signInWithMicrosoft(): Promise<void>;
  cancelMicrosoft(): Promise<void>;
}): ConnectForm {
  const microsoft = createMicrosoftSignIn({
    signIn: signInWithMicrosoft,
    cancel: cancelMicrosoft,
  });
  let shown: MailAccount | null = null;
  const { host, port, smtpHost, smtpPort, user, password } = serverFields();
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
    microsoft.element,
    el('h3', {
      className: 'mail-connect-subtitle',
      textContent: 'Other mail',
    }),
    el('p', {
      className: 'hint',
      textContent:
        'Ariadne reads your inbox over IMAP and sends the replies you write over SMTP, with the same user name and password. Gmail, iCloud and Fastmail need an app password, made in your account’s security settings.',
    }),
    el('div', { className: 'mail-server' }, host.row, port.row),
    el('div', { className: 'mail-server' }, smtpHost.row, smtpPort.row),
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
        smtp: {
          host: smtpHost.input.value.trim(),
          port: Number(smtpPort.input.value) || DEFAULT_SMTP_PORT,
        },
        signIn: 'password',
      },
      secret: password.input.value,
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
      shown = account;
      // A Microsoft account's servers are not the user's to type.
      const typed = account?.signIn === 'password' ? account : null;
      if (typed && !element.contains(document.activeElement)) {
        host.input.value = typed.host;
        port.input.value = String(typed.port);
        user.input.value = typed.user;
        smtpHost.input.value = typed.smtp?.host ?? smtpFor(typed.host);
        smtpPort.input.value = String(typed.smtp?.port ?? DEFAULT_SMTP_PORT);
      }
      if (problem !== undefined) status.textContent = problem;
    },
    focus() {
      if (shown?.signIn === 'microsoft') microsoft.button.focus();
      else (host.input.value ? password.input : host.input).focus();
    },
    cancel: () => microsoft.cancel(),
  };
}
