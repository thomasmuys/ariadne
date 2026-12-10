import type { MailStatus } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../host-client.ts';
import {
  MailCredentials,
  type MailHost,
  type PasswordStore,
} from './credentials.ts';

const READY: MailStatus = {
  account: {
    host: 'imap.example.com',
    port: 993,
    user: 'me@example.com',
    smtp: { host: 'smtp.example.com', port: 465 },
  },
  state: 'ready',
  syncedAt: null,
};
const LOGIN = { account: READY.account, password: 'app-password' };

function fakes({ encryption = true, refuse = false } = {}) {
  let stored: string | undefined;
  const passwords: PasswordStore = {
    get: () => stored,
    available: () => encryption,
    set: (secret) => {
      stored = secret ?? undefined;
    },
  };
  let listener: ((state: HostConnectionState) => void) | undefined;
  const call = vi.fn((method: string) =>
    refuse && method === 'mail.connect'
      ? Promise.reject(
          new Error('The server refused the user name or app password.'),
        )
      : Promise.resolve(READY),
  );
  const host = {
    call,
    onState: (next: (state: HostConnectionState) => void) => {
      listener = next;
      return () => undefined;
    },
  } as unknown as MailHost;
  return {
    credentials: new MailCredentials(host, passwords),
    call,
    stored: () => stored,
    connected: () => listener?.({ status: 'connected', health: {} as never }),
  };
}

describe('MailCredentials', () => {
  it('keeps the password only once the host signed in with it', async () => {
    const fake = fakes();
    await expect(fake.credentials.connect(LOGIN)).resolves.toEqual(READY);
    expect(fake.call).toHaveBeenCalledWith('mail.connect', LOGIN);
    expect(fake.stored()).toBe('app-password');
  });

  it('keeps nothing when the host refuses the sign-in', async () => {
    const fake = fakes({ refuse: true });
    await expect(fake.credentials.connect(LOGIN)).rejects.toThrow(/refused/);
    expect(fake.stored()).toBeUndefined();
  });

  it('refuses to connect when the computer cannot encrypt the password', async () => {
    const fake = fakes({ encryption: false });
    await expect(fake.credentials.connect(LOGIN)).rejects.toThrow(/securely/);
    expect(fake.call).not.toHaveBeenCalled();
  });

  it('refuses a login that is not one', async () => {
    const fake = fakes();
    await expect(fake.credentials.connect({ password: 'x' })).rejects.toThrow();
    expect(fake.call).not.toHaveBeenCalled();
  });

  it('hands the stored password to the host on every connect', async () => {
    const fake = fakes();
    fake.credentials.follow();
    fake.connected();
    expect(fake.call).not.toHaveBeenCalled();
    await fake.credentials.connect(LOGIN);
    fake.connected();
    expect(fake.call).toHaveBeenLastCalledWith('mail.unlock', {
      password: 'app-password',
    });
  });

  it('forgets the password on disconnect', async () => {
    const fake = fakes();
    await fake.credentials.connect(LOGIN);
    await fake.credentials.disconnect();
    expect(fake.stored()).toBeUndefined();
    expect(fake.call).toHaveBeenLastCalledWith('mail.disconnect');
  });

  it('keeps nothing when a disconnect comes while signing in', async () => {
    const fake = fakes();
    const connecting = fake.credentials.connect(LOGIN);
    await fake.credentials.disconnect();
    await expect(connecting).rejects.toThrow(/disconnected/);
    expect(fake.stored()).toBeUndefined();
  });
});
