import {
  type BackupEncryption,
  type BackupStatus,
  MIN_PASSPHRASE_LENGTH,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { armOnce } from './armed-button.ts';
import { button, el } from './dom.ts';
import { errorText } from './error-text.ts';

export type BackupEncryptionApi = Pick<AriadneBridge, 'setBackupPassphrase'>;

/** What the block says about backups in each state. */
export const ENCRYPTION_TEXT: Record<BackupEncryption, string> = {
  off: 'Backups are plain files: anyone who can open the backup folder can read the whole workspace. A passphrase encrypts them. If you forget it, no encrypted backup can be restored, and nobody can recover it for you.',
  on: 'New backups are encrypted with your passphrase. Keep it somewhere safe, such as a password manager: without it they cannot be restored.',
  locked:
    'Backups are encrypted, but this computer does not have the passphrase, so Ariadne makes no backups. Enter the passphrase to go on.',
};

const SUBMIT_TEXT: Record<BackupEncryption, string> = {
  off: 'Encrypt backups',
  on: 'Change passphrase',
  locked: 'Use passphrase',
};

const OPEN_TEXT: Record<BackupEncryption, string> = {
  off: 'Encrypt backups…',
  on: 'Change passphrase…',
  locked: 'Enter passphrase…',
};

/** What is wrong with the two typed passphrases, or '' when they will do. */
export function passphraseProblem(first: string, second: string): string {
  if (first.length < MIN_PASSPHRASE_LENGTH)
    return `Use at least ${MIN_PASSPHRASE_LENGTH} characters.`;
  if (first !== second) return 'The two passphrases differ.';
  return '';
}

export interface BackupEncryptionBlock {
  element: HTMLElement;
  /** Shows `status`; never touches what the user is typing. */
  update(status: BackupStatus | undefined): void;
  /** Clears and hides the form, when the user leaves the section. */
  close(): void;
}

/**
 * Encrypt backups, under Settings › Backups (the host makes today's backup
 * again when encryption is turned on or the passphrase changes): turn it on with a passphrase,
 * change it, or stop. Every element is made once and only shown, hidden or
 * relabelled, so a host event never replaces a field the user types in. The
 * passphrase goes to the app's main process, which keeps it in the OS
 * keychain; the fields are cleared as soon as it is sent.
 */
export function createBackupEncryption(
  api: BackupEncryptionApi,
): BackupEncryptionBlock {
  let state: BackupEncryption = 'off';
  let busy = false;
  const text = el('p');
  const error = el('p', { className: 'backup-error' });
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const announcer = el('p', { className: 'visually-hidden' });
  announcer.setAttribute('role', 'status');

  const first = passwordField('backup-passphrase', 'Passphrase');
  const second = passwordField('backup-passphrase-again', 'Type it again');
  const submit = el('button', { type: 'submit', className: 'primary small' });
  const cancel = button('Cancel', () => closeForm(), { className: 'small' });
  const form = el(
    'form',
    { className: 'backup-passphrase', noValidate: true, hidden: true },
    first.row,
    second.row,
    el('div', { className: 'backup-actions' }, submit, cancel),
  );
  const openForm = button('', () => showForm(), { className: 'small' });
  const stop = button('Stop encrypting', () => undefined, {
    className: 'small danger',
  });
  armOnce(stop, {
    armedText: 'Press again to stop',
    armedLabel: 'Press again to stop encrypting backups',
    onConfirm: () => {
      void send(null, 'New backups are plain files again.');
    },
  });
  const actions = el('div', { className: 'backup-actions' }, openForm, stop);
  const element = el(
    'div',
    { className: 'backup-encryption', hidden: true },
    el('h3', {
      className: 'settings-subhead',
      id: 'backup-encryption',
      textContent: 'Encrypt backups',
    }),
    text,
    actions,
    form,
    error,
    announcer,
  );

  function showForm(): void {
    form.hidden = false;
    actions.hidden = true;
    first.input.focus();
  }

  function clearForm(): void {
    first.input.value = '';
    second.input.value = '';
    form.hidden = true;
    actions.hidden = false;
    setError('');
  }

  function closeForm(): void {
    clearForm();
    openForm.focus();
  }

  function setError(message: string): void {
    error.textContent = message;
    error.hidden = !message;
  }

  function setBusy(on: boolean): void {
    busy = on;
    // Stays focusable while busy (docs/lessons.md): presses are ignored.
    submit.setAttribute('aria-disabled', String(on));
    stop.setAttribute('aria-disabled', String(on));
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    const problem = passphraseProblem(first.input.value, second.input.value);
    if (problem) {
      setError(problem);
      (first.input.value.length < MIN_PASSPHRASE_LENGTH
        ? first.input
        : second.input
      ).focus();
      return;
    }
    const passphrase = first.input.value;
    // Never left in the window longer than it takes to send.
    first.input.value = '';
    second.input.value = '';
    void send(passphrase, 'Backups are now encrypted.');
  });

  async function send(passphrase: string | null, done: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.setBackupPassphrase(passphrase);
      form.hidden = true;
      actions.hidden = false;
      announcer.textContent = done;
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  function update(status: BackupStatus | undefined): void {
    element.hidden = !status?.folder;
    state = status?.encryption ?? 'off';
    text.textContent = ENCRYPTION_TEXT[state];
    text.className = state === 'locked' ? 'backup-error' : '';
    submit.textContent = SUBMIT_TEXT[state];
    openForm.textContent = OPEN_TEXT[state];
    stop.hidden = state === 'off';
  }

  return { element, update, close: clearForm };
}

function passwordField(
  id: string,
  label: string,
): { input: HTMLInputElement; row: HTMLElement } {
  const input = el('input', {
    id,
    type: 'password',
    className: 'field',
    autocomplete: 'new-password',
    spellcheck: false,
  });
  const row = el(
    'div',
    { className: 'settings-field' },
    el('label', { htmlFor: id, textContent: label }),
    input,
  );
  return { input, row };
}
