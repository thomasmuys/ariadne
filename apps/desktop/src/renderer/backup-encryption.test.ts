// @vitest-environment happy-dom
import type { BackupStatus } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBackupEncryption,
  ENCRYPTION_TEXT,
  passphraseProblem,
} from './backup-encryption.ts';

function status(overrides: Partial<BackupStatus> = {}): BackupStatus {
  return {
    folder: '/Volumes/nas/ariadne',
    backups: [],
    running: false,
    problem: null,
    setAsideFolder: null,
    setAside: { count: 0, bytes: 0 },
    encryption: 'off',
    sharedFiles: { on: true, last: null, restored: null },
    ...overrides,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(first: BackupStatus = status()) {
  document.body.innerHTML = '';
  const api = {
    setBackupPassphrase: vi.fn((passphrase: string | null) =>
      Promise.resolve(
        status({ encryption: passphrase === null ? 'off' : 'on' }),
      ),
    ),
  };
  const block = createBackupEncryption(api);
  document.body.append(block.element);
  block.update(first);
  const buttonNamed = (name: string) =>
    [...block.element.querySelectorAll('button')].find(
      (b) => b.textContent === name,
    );
  const input = (id: string) =>
    block.element.querySelector<HTMLInputElement>(`#${id}`)!;
  const submit = () =>
    block.element
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
  const error = () => block.element.querySelector<HTMLElement>('[role=alert]')!;
  return { api, block, buttonNamed, input, submit, error };
}

beforeEach(() => {
  vi.useRealTimers();
});

describe('passphraseProblem', () => {
  it('wants eight characters, typed the same twice', () => {
    expect(passphraseProblem('short', 'short')).toBe(
      'Use at least 8 characters.',
    );
    expect(passphraseProblem('correct horse', 'correct house')).toBe(
      'The two passphrases differ.',
    );
    expect(passphraseProblem('correct horse', 'correct horse')).toBe('');
  });
});

describe('Encrypt backups', () => {
  it('stays hidden until there is a backup folder', () => {
    const { block } = setup(status({ folder: null }));
    expect(block.element.hidden).toBe(true);
    block.update(status());
    expect(block.element.hidden).toBe(false);
    expect(block.element.textContent).toContain(ENCRYPTION_TEXT.off);
  });

  it('turns encryption on, clears the fields and backs up again', async () => {
    const { api, block, buttonNamed, input, submit, error } = setup();
    expect(buttonNamed('Stop encrypting')?.hidden).toBe(true);
    buttonNamed('Encrypt backups…')?.click();
    expect(document.activeElement).toBe(input('backup-passphrase'));

    input('backup-passphrase').value = 'correct horse';
    input('backup-passphrase-again').value = 'correct house';
    submit();
    expect(error().textContent).toBe('The two passphrases differ.');
    expect(api.setBackupPassphrase).not.toHaveBeenCalled();

    input('backup-passphrase-again').value = 'correct horse';
    submit();
    expect(input('backup-passphrase').value).toBe('');
    expect(input('backup-passphrase-again').value).toBe('');
    await settle();
    expect(api.setBackupPassphrase).toHaveBeenCalledWith('correct horse');
    expect(error().hidden).toBe(true);
    expect(block.element.querySelector('form')?.hidden).toBe(true);

    block.update(status({ encryption: 'on' }));
    expect(block.element.textContent).toContain(ENCRYPTION_TEXT.on);
    expect(buttonNamed('Change passphrase…')).toBeDefined();
  });

  it('keeps what the user types when the status changes', () => {
    const { block, buttonNamed, input } = setup();
    buttonNamed('Encrypt backups…')?.click();
    input('backup-passphrase').value = 'half typ';
    const field = input('backup-passphrase');
    block.update(status({ running: true }));
    expect(input('backup-passphrase')).toBe(field);
    expect(field.value).toBe('half typ');
    expect(document.activeElement).toBe(field);
  });

  it('says why the app could not keep the passphrase', async () => {
    const { api, buttonNamed, input, submit, error } = setup();
    api.setBackupPassphrase.mockRejectedValueOnce(
      new Error('This computer cannot store the passphrase securely.'),
    );
    buttonNamed('Encrypt backups…')?.click();
    input('backup-passphrase').value = 'correct horse';
    input('backup-passphrase-again').value = 'correct horse';
    submit();
    await settle();
    expect(error().textContent).toContain('cannot store the passphrase');
  });

  it('clears what was typed when the section closes', () => {
    const { block, buttonNamed, input } = setup();
    buttonNamed('Encrypt backups…')?.click();
    input('backup-passphrase').value = 'half typ';
    block.close();
    expect(input('backup-passphrase').value).toBe('');
    expect(block.element.querySelector('form')?.hidden).toBe(true);
  });

  it('asks for the passphrase when this computer does not have it', () => {
    const { block, buttonNamed } = setup(status({ encryption: 'locked' }));
    expect(block.element.textContent).toContain(ENCRYPTION_TEXT.locked);
    buttonNamed('Enter passphrase…')?.click();
    expect(
      block.element.querySelector('button[type=submit]')?.textContent,
    ).toBe('Use passphrase');
  });

  it('stops encrypting on a second press', async () => {
    const { api, buttonNamed } = setup(status({ encryption: 'on' }));
    buttonNamed('Stop encrypting')?.click();
    expect(api.setBackupPassphrase).not.toHaveBeenCalled();
    buttonNamed('Press again to stop')?.click();
    await settle();
    expect(api.setBackupPassphrase).toHaveBeenCalledWith(null);
  });
});
